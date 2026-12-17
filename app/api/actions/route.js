import { NextResponse } from 'next/server'
import { auth, currentUser } from '@clerk/nextjs/server'
import { sql } from '@vercel/postgres'
import { ensureDatabase, getPgUrl } from '@/lib/db'
import {
  getAppRoleContextForClerkUser,
  roleMayExportActionList,
  roleMayPostManualAction,
  roleMayViewGlobalActionsList,
} from '@/lib/app-role-access'
import { buildActionsExportCsv } from '@/lib/action-export-csv'
import { filterActionsForView } from '@/lib/action-list-view-filters'
import { ensureRepairActionFields } from '@/lib/repair-action-fields'
import { ensureCaretakerActionTrackingFields } from '@/lib/caretaker-estates-action-fields'
import { insertActionWithOptionalColumns } from '@/lib/action-insert-columns'
import {
  ISSUE_RECIPIENT_UNAVAILABLE_MESSAGE,
  isRecipientPersonFkError,
  validateActionRecipientForInsert,
} from '@/lib/validate-issue-recipient'
import { getRequestTrace, logAccessTrace, roleTrace } from '@/lib/access-trace'
import { deduplicateActionRowsById } from '@/lib/deduplicate-actions'
import { ensureIssueNumberFields } from '@/lib/issue-number-fields'
import { buildActionListWhere, normalizeActionListStatus } from '@/lib/action-list-filters'
import {
  REVIEW_ANSWER_LATERAL,
  classifyOutstandingAction,
  summariseOutstandingReview,
  withReviewFields,
} from '@/lib/outstanding-action-review'
import {
  groundsMaintenanceMatch,
  matchesGroundsSource,
  matchesServiceFilter,
} from '@/lib/grounds-maintenance-queue'
import { buildGroundsMaintenanceReportCsv } from '@/lib/grounds-maintenance-report'
import {
  identityOwnsInspection,
  loadScopedOperationalIdentity,
  roleMustScopeToOwnOperationalRecords,
} from '@/lib/own-record-scope'
import { isRepairsContactAccess } from '@/lib/repairs-contact-rules'
import { forbidRepairsContactRequest, resolveRepairsMailbox } from '@/lib/repairs-contact-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GROUNDS_CANDIDATE_SQL = `(
  lower(trim(COALESCE(a.category, ''))) IN (
    'grounds', 'grounds_maintenance', 'esm_hedge_maintenance_rating',
    'esm_photo_comment_issue', 'estate_walkabout'
  )
  OR left(COALESCE(a.question_id, ''), 3) = 'gm_'
  OR left(COALESCE(a.question_id, ''), 3) = 'ew_'
  OR COALESCE(a.title, '') ILIKE '%ground%'
  OR COALESCE(a.section_name, '') ILIKE '%ground%'
  OR COALESCE(a.title, '') ILIKE '%garden%'
  OR COALESCE(a.title, '') ILIKE '%hedge%'
  OR COALESCE(a.title, '') ILIKE '%shrub%'
  OR COALESCE(a.title, '') ILIKE '%weed%'
  OR COALESCE(a.title, '') ILIKE '%play area%'
  OR COALESCE(a.section_name, '') ILIKE '%play area%'
)`

const OPTIONAL_INSPECTION_COLUMNS = [
  'form_name',
  'completed_by_name',
  'created_by_name',
  'user_email',
  'address',
  'location',
]

async function getAvailableInspectionColumns() {
  try {
    const result = await sql`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'inspections'
        AND column_name = ANY(${OPTIONAL_INSPECTION_COLUMNS})
    `
    return new Set((result.rows || []).map((row) => row.column_name))
  } catch (error) {
    console.warn('[Actions API] inspection column lookup failed:', error?.message || error)
    return new Set()
  }
}

function optionalInspectionColumn(availableColumns, columnName) {
  return availableColumns.has(columnName) ? `i.${columnName}` : 'NULL::text'
}

function currentUserDisplayName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || user?.fullName || null
}

function currentUserEmail(user) {
  return user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || null
}

function buildActionsSelect({ where = '', limit = '', availableInspectionColumns }) {
  const inspectionFormName = optionalInspectionColumn(availableInspectionColumns, 'form_name')
  const inspectionCompletedByName = optionalInspectionColumn(availableInspectionColumns, 'completed_by_name')
  const inspectionCreatedByName = optionalInspectionColumn(availableInspectionColumns, 'created_by_name')
  const inspectionUserEmail = optionalInspectionColumn(availableInspectionColumns, 'user_email')
  const inspectionAddress = optionalInspectionColumn(availableInspectionColumns, 'address')
  const inspectionLocation = optionalInspectionColumn(availableInspectionColumns, 'location')

  const innerSql = `
    SELECT
      a.id, a.inspection_id, a.section_id, a.section_name, a.question_id,
      a.category, a.priority, a.title, a.description,
      a.location,
      a.status, a.comment, a.recipient_person_id, a.auto_created,
      a.photo_urls,
      a.block_id, a.cost_code, a.issue_pdf_url, a.issue_number,
      a.job_number, a.expected_completion_date,
      a.repair_notes, a.repair_photo_url, a.repair_updated_at,
      a.completed_at, a.notification_sent_at,
      a.created_at, a.updated_at,
      COALESCE(
        CASE WHEN lower(trim(COALESCE(i.inspector_name, ''))) <> 'inspector' THEN NULLIF(trim(i.inspector_name), '') END,
        NULLIF(trim(${inspectionCompletedByName}), ''),
        NULLIF(trim(${inspectionCreatedByName}), ''),
        NULLIF(trim(completed_person.name), ''),
        NULLIF(trim(completed_user.email), ''),
        NULLIF(trim($1), ''),
        NULLIF(trim(${inspectionUserEmail}), ''),
        NULLIF(trim($2), ''),
        CASE WHEN i.inspector_id LIKE '%@%' THEN NULLIF(trim(i.inspector_id), '') END
      ) AS created_by,
      p.name AS assigned_to,
      p.email AS assigned_to_email,
      i.title AS inspection_title,
      i.template_name AS inspection_template_name,
      tv.snapshot->>'title' AS template_title,
      COALESCE(tv.snapshot->>'name', tv.template_name) AS template_name,
      ${inspectionFormName} AS inspection_form_name,
      i.type AS inspection_type,
      i.source AS inspection_source,
      i.location_label AS inspection_location_label,
      ${inspectionAddress} AS inspection_address,
      ${inspectionLocation} AS inspection_location,
      CASE WHEN lower(trim(COALESCE(i.inspector_name, ''))) <> 'inspector' THEN NULLIF(trim(i.inspector_name), '') END AS inspection_inspector_name,
      ${inspectionCompletedByName} AS inspection_completed_by_name,
      ${inspectionCreatedByName} AS inspection_created_by_name,
      ${inspectionUserEmail} AS inspection_user_email,
      NULLIF(trim(completed_user.email), '') AS inspection_inspector_email,
      NULLIF(trim(i.inspector_id), '') AS inspection_inspector_id,
      NULLIF(trim($1), '') AS current_user_name,
      NULLIF(trim($2), '') AS current_user_email,
      i.due_date AS inspection_due_date,
      i.submitted_at AS inspection_submitted_at,
      i.created_at AS inspection_created_at,
      answer_review.inspection_answer,
      answer_review.inspection_notes,
      e.name AS estate_name,
      b.name AS block_name,
      COALESCE(
        NULLIF(CONCAT_WS(' / ', e.name, b.name), ''),
        i.location_label,
        ${inspectionAddress},
        ${inspectionLocation},
        i.title
      ) AS estate_block_name
    FROM actions a
    LEFT JOIN inspections i ON i.id = a.inspection_id
    ${REVIEW_ANSWER_LATERAL}
    LEFT JOIN template_versions tv ON tv.id = i.template_version_id
    LEFT JOIN users completed_user ON completed_user.clerk_user_id = i.inspector_id OR lower(trim(completed_user.email)) = lower(trim(i.inspector_id))
    LEFT JOIN people completed_person ON completed_person.id = completed_user.people_id OR lower(trim(completed_person.email)) = lower(trim(COALESCE(completed_user.email, i.inspector_id, '')))
    LEFT JOIN estates e ON e.id = i.estate_id
    LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
    LEFT JOIN people p ON p.id = a.recipient_person_id
    ${where}
  `
  return `
    SELECT *
    FROM (
      SELECT DISTINCT ON (inner_actions.id)
        inner_actions.*
      FROM (${innerSql}) inner_actions
      ORDER BY inner_actions.id, inner_actions.created_at DESC
    ) actions_list
    ORDER BY actions_list.created_at DESC
    ${limit}
  `
}

function buildCoreFallbackSelect(whereSql) {
  return `
    SELECT
      a.id, a.inspection_id, a.section_id, a.section_name, a.question_id,
      a.category, a.priority, a.title, a.description, a.location,
      a.status, a.comment, a.recipient_person_id, a.auto_created,
      a.photo_urls,
      a.block_id, a.cost_code, a.issue_pdf_url, a.issue_number,
      a.job_number, a.expected_completion_date,
      a.repair_notes, a.repair_photo_url, a.repair_updated_at,
      a.completed_at, a.notification_sent_at,
      a.created_at, a.updated_at,
      NULL::text AS created_by,
      'Assigned' AS assigned_to,
      NULL::text AS assigned_to_email,
      NULL::text AS inspection_title,
      NULL::text AS inspection_template_name,
      NULL::text AS template_title,
      NULL::text AS template_name,
      NULL::text AS inspection_form_name,
      NULL::text AS inspection_type,
      NULL::text AS inspection_source,
      NULL::text AS inspection_location_label,
      NULL::text AS inspection_address,
      NULL::text AS inspection_location,
      NULL::text AS inspection_inspector_name,
      NULL::text AS inspection_completed_by_name,
      NULL::text AS inspection_created_by_name,
      NULL::text AS inspection_user_email,
      NULL::text AS inspection_inspector_email,
      NULL::text AS inspection_inspector_id,
      NULL::text AS current_user_name,
      NULL::text AS current_user_email,
      NULL::timestamptz AS inspection_due_date,
      NULL::timestamptz AS inspection_submitted_at,
      NULL::timestamptz AS inspection_created_at,
      NULL::text AS estate_name,
      NULL::text AS block_name,
      NULL::text AS estate_block_name
    FROM actions a
    WHERE ${whereSql}
    ORDER BY a.created_at DESC
  `
}

// GET - Fetch all actions
export async function GET(request) {
  let searchParams
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const cu = await currentUser()
    const roleCtx = await getAppRoleContextForClerkUser(
      userId,
      cu?.publicMetadata?.isAdmin === true,
      { ...cu?.publicMetadata, ...cu?.privateMetadata, ...cu?.unsafeMetadata }
    )

    await ensureDatabase()
    await ensureCaretakerActionTrackingFields(sql)
    const pgUrl = getPgUrl()
    if (!pgUrl) {
      return NextResponse.json(
        { error: 'Database not configured. Please set up Postgres.' },
        { status: 503 }
      )
    }
    searchParams = new URL(request.url).searchParams
    const inspectionId = searchParams.get('inspection_id')
    const questionId = searchParams.get('question_id')
    const search = searchParams.get('q') || ''
    const defaultStatus = inspectionId ? 'all' : 'active'
    const status = normalizeActionListStatus(searchParams.get('status'), defaultStatus)
    const includeFalseActions = Boolean(questionId) || searchParams.get('include_false') === '1'
    let actionInspectionTrace = {}
    if (inspectionId) {
      try {
        const inspectionTraceResult = await sql`
          SELECT id, template_id, template_name, type, source
          FROM inspections
          WHERE id = ${inspectionId}
          LIMIT 1
        `
        const inspectionTraceRow = inspectionTraceResult.rows[0] || null
        actionInspectionTrace = {
          inspection_template_id: inspectionTraceRow?.template_id || null,
          template_name: inspectionTraceRow?.template_name || null,
          inspection_type: inspectionTraceRow?.type || null,
          inspection_source: inspectionTraceRow?.source || null,
        }
      } catch (traceError) {
        actionInspectionTrace = { inspection_trace_error: traceError?.message || String(traceError) }
      }
    }

    let repairsMailboxId
    if (isRepairsContactAccess(roleCtx)) {
      const resolved = await resolveRepairsMailbox()
      repairsMailboxId = resolved.mailbox?.id || ''
    }

    const globalList = !inspectionId
    const mayViewActions = !globalList || roleMayViewGlobalActionsList(roleCtx.normalized, roleCtx.clerkIsAdmin)
    logAccessTrace('api.actions.get.permission', {
      ...getRequestTrace(request),
      user_id: userId,
      inspection_id: inspectionId || null,
      question_id: questionId || null,
      global_list: globalList,
      ...actionInspectionTrace,
      ...roleTrace(roleCtx),
      permission: globalList ? 'roleMayViewGlobalActionsList' : 'inspection_actions_read',
      allowed: mayViewActions,
    })
    if (!mayViewActions) {
      logAccessTrace('api.actions.get.forbidden', {
        ...getRequestTrace(request),
        user_id: userId,
        inspection_id: inspectionId || null,
        ...actionInspectionTrace,
        ...roleTrace(roleCtx),
        failure_source: '/api/actions',
      })
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const exportCsv = searchParams.get('format') === 'csv'
    if (exportCsv && !roleMayExportActionList(roleCtx.normalized, roleCtx.clerkIsAdmin)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const scopeOwn = roleMustScopeToOwnOperationalRecords(roleCtx.normalized, roleCtx.clerkIsAdmin)
    const identity = scopeOwn
      ? await loadScopedOperationalIdentity(userId, currentUserEmail(cu))
      : null
    if (scopeOwn && inspectionId) {
      const inspectionOwner = await sql`
        SELECT inspector_id FROM inspections WHERE id = ${inspectionId} LIMIT 1
      `
      if (!inspectionOwner.rows[0]) {
        return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
      }
      if (!identityOwnsInspection(identity, inspectionOwner.rows[0].inspector_id)) {
        logAccessTrace('api.actions.get.forbidden', {
          ...getRequestTrace(request),
          user_id: userId,
          inspection_id: inspectionId,
          ...actionInspectionTrace,
          ...roleTrace(roleCtx),
          failure_source: '/api/actions own-record',
        })
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }
    
    const service = String(searchParams.get('service') || 'all').trim().toLowerCase()
    const queue = String(searchParams.get('queue') || '').trim().toLowerCase()
    const source = String(searchParams.get('source') || 'all').trim().toLowerCase()
    const includeReview = searchParams.get('include_review') === '1'
    let result
    let totalCount = 0
    let countedFromDatabase = false
    const listFilter = {
      inspectionId,
      questionId,
      status,
      search,
      includeFalseActions,
      ownRecord: scopeOwn ? identity : null,
      ...(repairsMailboxId !== undefined ? { repairsMailboxId } : {}),
    }
    if (searchParams.get('format') === 'grounds_report') {
      if (!roleMayExportActionList(roleCtx.normalized, roleCtx.clerkIsAdmin)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      try {
        const reportWhere = buildActionListWhere({
          ...listFilter,
          status: 'all',
          search: '',
          startIndex: 1,
        })
        const reportResult = await sql.query(
          `SELECT a.id, a.category, a.title, a.question_id, a.section_name, a.status, a.comment,
                  a.description, a.created_at, a.updated_at, a.repair_notes, a.repair_updated_at,
                  a.priority, a.expected_completion_date, a.issue_number, a.inspection_id, a.location,
                  i.template_name, i.type AS inspection_type, i.submitted_at AS inspection_submitted_at,
                  i.created_at AS inspection_created_at, i.location_label AS inspection_location_label,
                  e.name AS estate_name, b.name AS block_name,
                  COALESCE(NULLIF(CONCAT_WS(' / ', e.name, b.name), ''), i.location_label, a.location) AS estate_block_name
           FROM actions a
           LEFT JOIN inspections i ON i.id = a.inspection_id
           LEFT JOIN estates e ON e.id = i.estate_id
           LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
           WHERE ${reportWhere.sql}
             AND ${GROUNDS_CANDIDATE_SQL}`,
          reportWhere.params
        )
        let reportRows = filterActionsForView(reportResult.rows || [], {
          dateFrom: searchParams.get('date_from') || '',
          dateTo: searchParams.get('date_to') || '',
          location: searchParams.get('location') || '',
          person: searchParams.get('person') || '',
        })
        reportRows = reportRows.filter((row) => {
          const match = groundsMaintenanceMatch(row)
          if (source !== 'all' && match.source !== source) return false
          return match.include || match.confidence === 'unconfident'
        })
        return new NextResponse(buildGroundsMaintenanceReportCsv(reportRows), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="grounds-maintenance-report.csv"',
            'Cache-Control': 'no-store',
          },
        })
      } catch (reportError) {
        console.error('[Actions API] grounds report failed:', reportError?.message || reportError)
        return NextResponse.json({ error: 'Could not build the Grounds Maintenance report' }, { status: 500 })
      }
    }

    try {
      await ensureRepairActionFields(sql)
      await ensureIssueNumberFields(sql)
      const availableInspectionColumns = await getAvailableInspectionColumns()
      const currentUserName = currentUserDisplayName(cu)
      const clerkEmail = currentUserEmail(cu)
      const countWhere = buildActionListWhere({
        ...listFilter,
        startIndex: 1,
      })
      const countResult = await sql.query(
        `SELECT COUNT(DISTINCT a.id)::int AS total FROM actions a WHERE ${countWhere.sql}`,
        countWhere.params
      )
      totalCount = Number(countResult.rows[0]?.total || 0)
      countedFromDatabase = true
      const listWhere = buildActionListWhere({
        ...listFilter,
        startIndex: 3,
      })
      const queryParams = [currentUserName, clerkEmail, ...listWhere.params]
      const queryText = buildActionsSelect({
        availableInspectionColumns,
        where: `WHERE ${listWhere.sql}`,
      })
      result = await sql.query(queryText, queryParams)
      if (inspectionId && !questionId) {
        console.log('[Actions API] Query successful for inspection_id:', inspectionId, '- found', result.rows.length, 'actions')
      }
    } catch (dbError) {
      console.error('[Actions API] Query failed for inspection_id:', inspectionId, 'error:', dbError?.message || dbError)
      try {
        const fallbackWhere = buildActionListWhere({
          ...listFilter,
          startIndex: 1,
        })
        result = await sql.query(buildCoreFallbackSelect(fallbackWhere.sql), fallbackWhere.params)
        console.warn(
          '[Actions API] Used core actions fallback for inspection_id:',
          inspectionId || '(global)',
          '- found',
          result.rows.length,
          'actions'
        )
      } catch (fallbackError) {
        console.error('[Actions API] Fallback query failed for inspection_id:', inspectionId, 'error:', fallbackError?.message || fallbackError)
        result = { rows: [] }
      }
    }

    const rows = (Array.isArray(result.rows) ? result.rows : []).map(withReviewFields)
    const dedupedRows = deduplicateActionRowsById(rows)
    if (inspectionId && dedupedRows.length !== rows.length) {
      console.warn(
        '[Actions API] Deduped inflated action rows for inspection_id:',
        inspectionId,
        rows.length,
        '->',
        dedupedRows.length
      )
    }
    if (!countedFromDatabase) totalCount = dedupedRows.length
    const narrowed = service !== 'all' || queue === 'needs_action' || queue === 'needs_review' || source !== 'all'
    const viewRows = narrowed
      ? dedupedRows.filter((row) => {
          if (!matchesServiceFilter(row, service)) return false
          if (service === 'grounds' && !matchesGroundsSource(row, source)) return false
          if (queue === 'needs_action' || queue === 'needs_review') {
            return classifyOutstandingAction(row) === queue
          }
          return true
        })
      : dedupedRows
    if (narrowed) totalCount = viewRows.length

    let reviewSummary = summariseOutstandingReview([])
    let unconfidentCount = 0
    if (includeReview) {
      try {
        const reviewWhere = buildActionListWhere({
          ...listFilter,
          status: 'active',
          search: '',
          startIndex: 1,
        })
        const reviewResult = await sql.query(
          `SELECT a.id, a.category, a.title, a.question_id, a.section_name, a.status, a.comment,
                  COALESCE(i.template_name, '') AS template_name,
                  COALESCE(i.type, '') AS inspection_type,
                  answer_review.inspection_answer,
                  answer_review.inspection_notes
           FROM actions a
           LEFT JOIN inspections i ON i.id = a.inspection_id
           ${REVIEW_ANSWER_LATERAL}
           WHERE ${reviewWhere.sql}`,
          reviewWhere.params
        )
        const reviewRows = (reviewResult.rows || []).map(withReviewFields)
        unconfidentCount = reviewRows.filter((row) => groundsMaintenanceMatch(row).confidence === 'unconfident').length
        const commentSummary = summariseOutstandingReview(reviewRows)
        const scopedRows = reviewRows.filter(
          (row) => matchesServiceFilter(row, service) && (service !== 'grounds' || matchesGroundsSource(row, source))
        )
        const scopedSummary = summariseOutstandingReview(scopedRows)
        reviewSummary = {
          ...scopedSummary,
          commentWork: commentSummary.commentWork,
          commentSatisfactory: commentSummary.commentSatisfactory,
          commentStill: commentSummary.commentStill,
          yesWithComment: commentSummary.yesWithComment,
        }
      } catch (reviewError) {
        console.warn('[Actions API] review counts failed:', reviewError?.message || reviewError)
      }
    }
    const reviewHeaders = {
      'X-Needs-Action-Count': String(reviewSummary.needsAction),
      'X-Needs-Review-Count': String(reviewSummary.needsReview),
      'X-Evidence-Only-Count': String(reviewSummary.evidence),
      'X-Cleaning-Comment-Work': String(reviewSummary.commentWork),
      'X-Cleaning-Comment-Satisfactory': String(reviewSummary.commentSatisfactory),
      'X-Cleaning-Comment-Still-Review': String(reviewSummary.commentStill),
      'X-Cleaning-Yes-Comment-Count': String(reviewSummary.yesWithComment),
      'X-Grounds-Unconfident-Count': String(unconfidentCount),
      'Access-Control-Expose-Headers':
        'X-Total-Count, X-Action-List-Status, X-Needs-Action-Count, X-Needs-Review-Count, X-Evidence-Only-Count, X-Cleaning-Comment-Work, X-Cleaning-Comment-Satisfactory, X-Cleaning-Comment-Still-Review, X-Cleaning-Yes-Comment-Count, X-Grounds-Unconfident-Count',
    }

    if (searchParams.get('format') === 'csv') {
      const filtered = filterActionsForView(viewRows, {
        dateFrom: searchParams.get('date_from') || '',
        dateTo: searchParams.get('date_to') || '',
        location: searchParams.get('location') || '',
        person: searchParams.get('person') || '',
      })
      return new NextResponse(buildActionsExportCsv(filtered), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="issues-actions.csv"',
          'X-Total-Count': String(filtered.length),
          'Cache-Control': 'no-store',
        },
      })
    }
    return NextResponse.json(viewRows, {
      headers: {
        'X-Total-Count': String(totalCount),
        'X-Action-List-Status': status,
        ...reviewHeaders,
      },
    })
  } catch (error) {
    console.error('Error fetching actions:', {
      inspectionId: searchParams?.get?.('inspection_id'),
      url: request.url,
      error: error?.message || String(error),
    })
    return NextResponse.json(
      { error: 'Failed to fetch actions', details: error?.message || String(error) },
      { status: 500 }
    )
  }
}

// POST - Create a new action
export async function POST(request) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const repairsContactBlock = await forbidRepairsContactRequest(userId)
    if (repairsContactBlock) return repairsContactBlock
    const cu = await currentUser()
    const roleCtx = await getAppRoleContextForClerkUser(
      userId,
      cu?.publicMetadata?.isAdmin === true,
      { ...cu?.publicMetadata, ...cu?.privateMetadata, ...cu?.unsafeMetadata }
    )
    const mayPostManualAction = roleMayPostManualAction(roleCtx.normalized, roleCtx.clerkIsAdmin)
    logAccessTrace('api.actions.post.permission', {
      ...getRequestTrace(request),
      user_id: userId,
      ...roleTrace(roleCtx),
      permission: 'roleMayPostManualAction',
      allowed: mayPostManualAction,
    })
    if (!mayPostManualAction) {
      logAccessTrace('api.actions.post.forbidden', {
        ...getRequestTrace(request),
        user_id: userId,
        ...roleTrace(roleCtx),
        failure_source: '/api/actions',
      })
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await ensureDatabase()
    const pgUrl = getPgUrl()
    if (!pgUrl) {
      return NextResponse.json(
        { error: 'Database not configured. Please set up Postgres.' },
        { status: 503 }
      )
    }
    const data = await request.json()
    await ensureRepairActionFields(sql)
    await ensureIssueNumberFields(sql)

    // DEDUPLICATION SAFEGUARD: Prevent duplicate actions for the same question
    // Check if an action already exists for this inspection + question + category combination
    if (data.inspection_id && data.question_id) {
      const existingCheck = await sql`
        SELECT id FROM actions
        WHERE inspection_id = ${data.inspection_id}
          AND question_id = ${data.question_id}
          AND (category = ${data.category || 'other'} OR category IS NULL)
        LIMIT 1
      `
      if (existingCheck.rows.length > 0) {
        console.warn(
          `[Actions API] Duplicate action blocked for inspection=${data.inspection_id}, question=${data.question_id}, category=${data.category}. Returning existing action.`
        )
        // Return existing action instead of creating duplicate
        const existing = await sql`
          SELECT a.* FROM actions a
          WHERE inspection_id = ${data.inspection_id}
            AND question_id = ${data.question_id}
          LIMIT 1
        `
        if (existing.rows.length > 0) {
          return NextResponse.json(existing.rows[0], { status: 200 })
        }
      }
    }
    
    // Generate ID if not provided
    const id = data.id || `action_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    let resolvedLocation = data.location || null
    if (!resolvedLocation && data.inspection_id) {
      const locRow = await sql`
        SELECT COALESCE(NULLIF(CONCAT_WS(' / ', e.name, b.name), ''), i.location_label) AS location
        FROM inspections i
        LEFT JOIN estates e ON e.id = i.estate_id
        LEFT JOIN blocks b ON b.id = i.block_id
        WHERE i.id = ${data.inspection_id}
        LIMIT 1
      `
      resolvedLocation = locRow.rows[0]?.location || null
    }
    
    const expectedCompletionDate = data.expected_completion_date
      ? data.expected_completion_date
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

    let actionRecipient = data.recipient_person_id || null
    if (actionRecipient) {
      const recipientValidation = await validateActionRecipientForInsert(sql, actionRecipient)
      if (recipientValidation.warning) {
        return NextResponse.json({ error: recipientValidation.warning }, { status: 400 })
      }
      actionRecipient = recipientValidation.personId
    }

    let result
    try {
      result = await insertActionWithOptionalColumns(sql, {
        fields: [
          ['id', id],
          ['inspection_id', data.inspection_id || null],
          ['section_id', data.section_id || null],
          ['section_name', data.section_name || null],
          ['question_id', data.question_id || null],
          ['category', data.category || 'other'],
          ['priority', data.priority || null],
          ['title', data.title],
          ['description', data.description || null],
          ['location', resolvedLocation],
          ['status', data.status || 'open'],
          ['comment', data.comment || null],
          ['recipient_person_id', actionRecipient],
          ['auto_created', data.auto_created || false],
          ['expected_completion_date', expectedCompletionDate],
          ['repair_notes', data.repair_notes || null],
          ['repair_photo_url', data.repair_photo_url || null],
          ['repair_updated_at', data.repair_notes || data.repair_photo_url ? new Date() : null],
        ],
        optionalFields: [
          ['block_id', data.block_id || null],
          ['cost_code', data.cost_code || null],
        ],
        returning: true,
      })
    } catch (insertErr) {
      if (isRecipientPersonFkError(insertErr)) {
        return NextResponse.json({ error: ISSUE_RECIPIENT_UNAVAILABLE_MESSAGE }, { status: 400 })
      }
      throw insertErr
    }
    
    return NextResponse.json(result.rows[0], { status: 201 })
  } catch (error) {
    console.error('Error creating action:', error)
    return NextResponse.json(
      { error: 'Failed to create action', details: error.message },
      { status: 500 }
    )
  }
}
