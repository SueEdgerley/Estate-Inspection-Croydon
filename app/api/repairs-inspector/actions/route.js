import { NextResponse } from 'next/server'
import { auth, currentUser } from '@clerk/nextjs/server'
import { sql } from '@vercel/postgres'
import { ensureDatabase, getPgUrl } from '@/lib/db'
import { ensureRepairActionFields } from '@/lib/repair-action-fields'
import { getAppRoleContextForClerkUser, isPrivilegedAdmin } from '@/lib/app-role-access'
import { isRepairsContactAccess } from '@/lib/repairs-contact-rules'
import {
  listRepairsMailboxActions,
  repairsMailboxError,
  resolveRepairsMailbox,
} from '@/lib/repairs-contact-access'
import { loadOwnRecordIdentity, loadScopedOperationalIdentity, operationalActionVisibilitySql } from '@/lib/own-record-scope'
import {
  raisedRepairVisibilitySql,
  emptyRepairsStatusTotals,
  repairsUpdatesCanUpdate,
  repairsUpdatesReadRole,
  repairsUpdatesStatusCountColumns,
  repairsUpdatesStatements,
  REPAIR_RECORD_SQL,
} from '@/lib/repairs-updates-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SELECT_FULL = `
  a.id, a.inspection_id, a.section_id, a.section_name, a.question_id,
  a.category, a.priority, a.title, a.description, a.location, a.status, a.comment,
  a.photo_urls, a.issue_pdf_url, a.job_number, a.expected_completion_date,
  a.repair_notes, a.repair_photo_url, a.repair_updated_at,
  a.created_at, a.updated_at,
  i.title AS inspection_title,
  i.submitted_at AS inspection_date,
  i.inspector_id,
  COALESCE(NULLIF(CONCAT_WS(' / ', e.name, b.name), ''), i.location_label, i.title) AS estate_block_name,
  p.name AS recipient_name,
  p.job_title AS recipient_job_title,
  p.category AS recipient_category
`

const SELECT_MIN = `
  a.id, a.inspection_id, a.section_id, a.section_name, a.question_id,
  a.category, a.priority, a.title, a.description, a.location, a.status, a.comment,
  '[]'::jsonb AS photo_urls,
  NULL::text AS issue_pdf_url,
  NULL::text AS job_number,
  NULL::date AS expected_completion_date,
  NULL::text AS repair_notes,
  NULL::text AS repair_photo_url,
  NULL::timestamptz AS repair_updated_at,
  a.created_at, a.updated_at,
  i.title AS inspection_title,
  NULL::timestamptz AS inspection_date,
  i.inspector_id,
  COALESCE(i.location_label, i.title) AS estate_block_name,
  NULL::text AS recipient_name,
  NULL::text AS recipient_job_title,
  NULL::text AS recipient_category
`

function emptyPayload({ reader, canUpdate, blocked = false, status = 'active' }) {
  return {
    actions: [],
    total: 0,
    page: 1,
    pageSize: 25,
    inProgressTotal: 0,
    statusTotals: emptyRepairsStatusTotals(),
    status,
    canUpdate,
    reader,
    blocked,
    selected: null,
  }
}

async function queryWithFallback(text, params, { repairColumns = true, superseded = true } = {}) {
  const select = repairColumns ? SELECT_FULL : SELECT_MIN
  const supersededSql = superseded ? 'AND a.superseded_by IS NULL AND i.superseded_by IS NULL' : ''
  const sqlText = text
    .replace('/*select*/', select)
    .replace('/*superseded*/', supersededSql)
  return sql.query(sqlText, params)
}

async function selectRows(whereSql, params, orderLimit) {
  const base = `
    SELECT /*select*/
    FROM actions a
    LEFT JOIN inspections i ON i.id = a.inspection_id
    LEFT JOIN estates e ON e.id = i.estate_id
    LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
    LEFT JOIN people p ON p.id = a.recipient_person_id
    WHERE ${whereSql}
      /*superseded*/
    ${orderLimit}
  `
  const attempts = [
    { repairColumns: true, superseded: true },
    { repairColumns: false, superseded: true },
    { repairColumns: false, superseded: false },
  ]
  let lastError = null
  for (const attempt of attempts) {
    try {
      const result = await queryWithFallback(base, params, attempt)
      return result.rows
    } catch (error) {
      lastError = error
      if (error?.code !== '42703') throw error
    }
  }
  throw lastError
}

function statusTotalsFromRow(row) {
  const totals = emptyRepairsStatusTotals()
  if (!row) return totals
  for (const key of Object.keys(totals)) totals[key] = Number(row[key] || 0)
  return totals
}

async function countStatusTotals(visibilitySql, params) {
  const text = `
    SELECT ${repairsUpdatesStatusCountColumns()}
    FROM actions a
    LEFT JOIN inspections i ON i.id = a.inspection_id
    LEFT JOIN estates e ON e.id = i.estate_id
    LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
    WHERE (${visibilitySql})
      AND ${REPAIR_RECORD_SQL}
      /*superseded*/
  `
  try {
    const result = await sql.query(
      text.replace('/*superseded*/', 'AND a.superseded_by IS NULL AND i.superseded_by IS NULL'),
      params
    )
    return statusTotalsFromRow(result.rows[0])
  } catch (error) {
    if (error?.code !== '42703') throw error
    const result = await sql.query(text.replace('/*superseded*/', ''), params)
    return statusTotalsFromRow(result.rows[0])
  }
}

async function countRows(whereSql, params) {
  const text = `
    SELECT COUNT(*)::int AS total
    FROM actions a
    LEFT JOIN inspections i ON i.id = a.inspection_id
    LEFT JOIN estates e ON e.id = i.estate_id
    LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
    WHERE ${whereSql}
      /*superseded*/
  `
  try {
    const result = await sql.query(text.replace('/*superseded*/', 'AND a.superseded_by IS NULL AND i.superseded_by IS NULL'), params)
    return Number(result.rows[0]?.total || 0)
  } catch (error) {
    if (error?.code !== '42703') throw error
    const result = await sql.query(text.replace('/*superseded*/', ''), params)
    return Number(result.rows[0]?.total || 0)
  }
}

export async function GET(request) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const cu = await currentUser()
    const roleCtx = await getAppRoleContextForClerkUser(userId, cu?.publicMetadata?.isAdmin === true, {
      ...cu?.publicMetadata,
      ...cu?.privateMetadata,
      ...cu?.unsafeMetadata,
    })
    if (isRepairsContactAccess(roleCtx)) {
      const resolved = await resolveRepairsMailbox()
      const mailboxError = repairsMailboxError(resolved)
      if (mailboxError) return mailboxError
      const actions = await listRepairsMailboxActions(resolved.mailbox.id)
      return NextResponse.json(actions)
    }

    const privileged = isPrivilegedAdmin(roleCtx.systemRole, roleCtx.clerkIsAdmin)
    const reader = privileged ? null : repairsUpdatesReadRole(roleCtx.normalized)
    const canUpdate = repairsUpdatesCanUpdate(roleCtx.normalized, privileged)
    const url = new URL(request.url)
    const status = url.searchParams.get('status') || 'active'
    const search = url.searchParams.get('q') || ''
    const inspectionId = url.searchParams.get('inspection') || ''
    const actionId = url.searchParams.get('action') || ''
    const page = url.searchParams.get('page') || '1'

    if (!getPgUrl()) return NextResponse.json({ error: 'Database not configured' }, { status: 503 })
    await ensureDatabase()
    await ensureRepairActionFields(sql)

    const email = cu?.primaryEmailAddress?.emailAddress || cu?.emailAddresses?.[0]?.emailAddress || ''
    let visibility = { sql: 'TRUE', params: [] }
    if (!privileged) {
      const identity = reader
        ? await loadOwnRecordIdentity(userId, email)
        : await loadScopedOperationalIdentity(userId, email)
      visibility = reader ? raisedRepairVisibilitySql(identity) : operationalActionVisibilitySql(identity)
    }

    const statements = repairsUpdatesStatements({
      visibility,
      status,
      search,
      inspectionId,
      page,
      actionId,
    })
    if (visibility.sql === 'FALSE') {
      return NextResponse.json(emptyPayload({
        reader,
        canUpdate,
        blocked: Boolean(actionId),
        status: statements.status,
      }))
    }

    const statusTotals = await countStatusTotals(visibility.sql, visibility.params)
    const inProgressTotal = statusTotals.in_progress
    const total = await countRows(statements.listWhere, statements.listParams)
    const pageCount = Math.max(1, Math.ceil(total / statements.pageSize))
    const currentPage = Math.min(statements.page, pageCount)
    const offset = (currentPage - 1) * statements.pageSize
    const pageParams = [...statements.listParams, statements.pageSize, offset]
    const limitIndex = statements.listParams.length + 1
    const actions = await selectRows(
      statements.listWhere,
      pageParams,
      `ORDER BY a.updated_at DESC, a.created_at DESC LIMIT $${limitIndex} OFFSET $${limitIndex + 1}`
    )

    let selected = null
    let blocked = false
    if (actionId) {
      const visible = await selectRows(statements.directWhere, statements.directParams, 'LIMIT 1')
      if (!visible.length) blocked = true
      else selected = visible[0]
    }

    return NextResponse.json({
      actions,
      total,
      page: currentPage,
      pageSize: statements.pageSize,
      inProgressTotal,
      statusTotals,
      status: statements.status,
      canUpdate,
      reader,
      blocked,
      selected,
    })
  } catch (error) {
    console.error('[repairs-inspector/actions] GET:', error)
    return NextResponse.json(
      { error: 'Failed to load repair actions', details: error?.message || String(error) },
      { status: 500 }
    )
  }
}
