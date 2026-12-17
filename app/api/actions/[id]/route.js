import { NextResponse } from 'next/server'
import { sql } from '@vercel/postgres'
import { ensureDatabase, getPgUrl } from '@/lib/db'
import { ensureRepairActionFields } from '@/lib/repair-action-fields'
import { ensureCaretakerActionTrackingFields } from '@/lib/caretaker-estates-action-fields'
import { nextCompletionTimestamp } from '@/lib/action-completion'
import { ensureIssueNumberFields } from '@/lib/issue-number-fields'
import {
  ISSUE_RECIPIENT_UNAVAILABLE_MESSAGE,
  isRecipientPersonFkError,
  validateActionRecipientForInsert,
} from '@/lib/validate-issue-recipient'
import {
  getOwnRecordViewer,
  loadActionAccessMeta,
  ownRecordActionForbidden,
} from '@/lib/own-record-access'
import { actionInRepairsQueue, repairsProgressRejection } from '@/lib/repairs-contact-rules'
import { caretakerRepairProgressRejection } from '@/lib/repairs-updates-access'
import {
  listRepairsProgress,
  recordRepairsProgress,
  repairsMailboxError,
  resolveRepairsMailbox,
} from '@/lib/repairs-contact-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const STATUS_VALUES = ['open', 'in_progress', 'completed', 'closed']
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
    console.warn('[Action Detail API] inspection column lookup failed:', error?.message || error)
    return new Set()
  }
}

function optionalInspectionColumn(availableColumns, columnName) {
  return availableColumns.has(columnName) ? `i.${columnName}` : 'NULL::text'
}

function normalizeStatus(value) {
  const status = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!status) return 'open'
  if (!STATUS_VALUES.includes(status)) {
    throw new Error(`Invalid repair status "${value}"`)
  }
  return status
}

function normalizeDateOnly(value) {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const date = String(value).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Expected completion date must be in YYYY-MM-DD format')
  }
  return date
}

// GET - Get action by ID
export async function GET(request, { params }) {
  try {
    const viewer = await getOwnRecordViewer({ allowRepairsContact: true })
    if (viewer.error) return viewer.error

    await ensureDatabase()
    const pgUrl = getPgUrl()
    if (!pgUrl) {
      return NextResponse.json(
        { error: 'Database not configured. Please set up Postgres.' },
        { status: 503 }
      )
    }
    const { id } = await params
    await ensureRepairActionFields(sql)
    await ensureIssueNumberFields(sql)
    const availableInspectionColumns = await getAvailableInspectionColumns()
    const inspectionFormName = optionalInspectionColumn(availableInspectionColumns, 'form_name')
    const inspectionCompletedByName = optionalInspectionColumn(availableInspectionColumns, 'completed_by_name')
    const inspectionCreatedByName = optionalInspectionColumn(availableInspectionColumns, 'created_by_name')
    const inspectionUserEmail = optionalInspectionColumn(availableInspectionColumns, 'user_email')
    const inspectionAddress = optionalInspectionColumn(availableInspectionColumns, 'address')
    const inspectionLocation = optionalInspectionColumn(availableInspectionColumns, 'location')
    const result = await sql.query(
      `
      SELECT 
        a.id, a.inspection_id, a.section_id, a.section_name, a.question_id,
        a.category, a.priority, a.title, a.description, a.location, a.status,
        a.comment, a.recipient_person_id, a.auto_created, a.photo_urls, a.issue_pdf_url,
        a.job_number, a.expected_completion_date, a.repair_notes, a.repair_photo_url, a.repair_updated_at,
        a.issue_number,
        a.created_at, a.updated_at,
        COALESCE(
          CASE WHEN lower(trim(COALESCE(i.inspector_name, ''))) <> 'inspector' THEN NULLIF(trim(i.inspector_name), '') END,
          NULLIF(trim(${inspectionCompletedByName}), ''),
          NULLIF(trim(${inspectionCreatedByName}), ''),
          NULLIF(trim(completed_person.name), ''),
          NULLIF(trim(completed_user.email), ''),
          NULLIF(trim(${inspectionUserEmail}), ''),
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
        i.due_date AS inspection_due_date,
        i.submitted_at AS inspection_submitted_at,
        i.created_at AS inspection_created_at,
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
      LEFT JOIN template_versions tv ON tv.id = i.template_version_id
      LEFT JOIN users completed_user ON completed_user.clerk_user_id = i.inspector_id OR lower(trim(completed_user.email)) = lower(trim(i.inspector_id))
      LEFT JOIN people completed_person ON completed_person.id = completed_user.people_id OR lower(trim(completed_person.email)) = lower(trim(COALESCE(completed_user.email, i.inspector_id, '')))
      LEFT JOIN estates e ON e.id = i.estate_id
      LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
      LEFT JOIN people p ON p.id = a.recipient_person_id
      WHERE a.id = $1
    `,
      [id]
    )

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: 'Action not found' },
        { status: 404 }
      )
    }

    const forbidden = ownRecordActionForbidden(viewer, {
      inspectorId: result.rows[0].inspection_inspector_id,
      recipientPersonId: result.rows[0].recipient_person_id,
    })
    if (forbidden) return forbidden

    if (viewer.repairsContact) {
      const resolved = await resolveRepairsMailbox()
      const mailboxError = repairsMailboxError(resolved)
      if (mailboxError) return mailboxError
      if (!actionInRepairsQueue(result.rows[0], resolved.mailbox.id)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      const progress = await listRepairsProgress([result.rows[0].id])
      return NextResponse.json({ ...result.rows[0], progress })
    }

    return NextResponse.json(result.rows[0])
  } catch (error) {
    console.error('Error fetching action:', error)
    return NextResponse.json(
      { error: 'Failed to fetch action', details: error.message },
      { status: 500 }
    )
  }
}

// PUT - Update action
export async function PUT(request, { params }) {
  let id = null
  let debugPayload = null
  try {
    const viewer = await getOwnRecordViewer({ allowRepairsContact: true })
    if (viewer.error) return viewer.error

    await ensureDatabase()
    const pgUrl = getPgUrl()
    if (!pgUrl) {
      return NextResponse.json(
        { error: 'Database not configured. Please set up Postgres.' },
        { status: 503 }
      )
    }
    const routeParams = await params
    id = routeParams.id
    const existing = await loadActionAccessMeta(id)
    if (!existing) {
      return NextResponse.json({ error: 'Action not found' }, { status: 404 })
    }
    const forbidden = ownRecordActionForbidden(viewer, {
      inspectorId: existing.inspector_id,
      recipientPersonId: existing.recipient_person_id,
    })
    if (forbidden) return forbidden

    const data = await request.json()
    if (viewer.roleCtx?.normalized === 'caretaker') {
      const rejection = caretakerRepairProgressRejection(data)
      if (rejection) return NextResponse.json({ error: rejection }, { status: 403 })
    }
    if (viewer.repairsContact) {
      const rejection = repairsProgressRejection(data)
      if (rejection) return NextResponse.json({ error: rejection }, { status: 403 })
      const resolved = await resolveRepairsMailbox()
      const mailboxError = repairsMailboxError(resolved)
      if (mailboxError) return mailboxError
      if (!actionInRepairsQueue(existing, resolved.mailbox.id)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }
    const repairFieldsAvailable = await ensureRepairActionFields(sql)
    if (!repairFieldsAvailable) {
      throw new Error('Repair action columns could not be verified or created on actions table')
    }
    await ensureCaretakerActionTrackingFields(sql)

    const normalizedData = {
      ...data,
      ...(data.status !== undefined ? { status: normalizeStatus(data.status) } : {}),
      ...(data.expected_completion_date !== undefined
        ? { expected_completion_date: normalizeDateOnly(data.expected_completion_date) }
        : {}),
    }

    if (normalizedData.recipient_person_id !== undefined && normalizedData.recipient_person_id) {
      const recipientValidation = await validateActionRecipientForInsert(sql, normalizedData.recipient_person_id)
      if (recipientValidation.warning) {
        return NextResponse.json({ error: recipientValidation.warning }, { status: 400 })
      }
      normalizedData.recipient_person_id = recipientValidation.personId
    }
    debugPayload = {
      action_id: id,
      fields: Object.keys(data || {}),
      job_number_present: data.job_number !== undefined && data.job_number !== null && data.job_number !== '',
      expected_completion_date: normalizedData.expected_completion_date ?? null,
      status: normalizedData.status ?? null,
      repair_notes_present: data.repair_notes !== undefined && data.repair_notes !== null && data.repair_notes !== '',
      repair_photo_url_present: data.repair_photo_url !== undefined && data.repair_photo_url !== null && data.repair_photo_url !== '',
    }

    let previousStatus = null
    if (normalizedData.status !== undefined) {
      const currentStatus = await sql.query('SELECT status FROM actions WHERE id = $1', [id])
      previousStatus = currentStatus.rows[0]?.status || null
    }

    const buildUpdateQuery = () => {
      const clauses = []
      const values = []
      const add = (column, value) => {
        values.push(value)
        clauses.push(`${column} = $${values.length}`)
      }

      if (normalizedData.category !== undefined) add('category', normalizedData.category)
      if (normalizedData.priority !== undefined) add('priority', normalizedData.priority)
      if (normalizedData.title !== undefined) add('title', normalizedData.title)
      if (normalizedData.description !== undefined) add('description', normalizedData.description)
      if (normalizedData.location !== undefined) add('location', normalizedData.location)
      if (normalizedData.status !== undefined) {
        add('status', normalizedData.status)
        const completion = nextCompletionTimestamp(previousStatus, normalizedData.status)
        if (completion !== undefined) add('completed_at', completion)
      }
      if (normalizedData.comment !== undefined) add('comment', normalizedData.comment)
      if (normalizedData.recipient_person_id !== undefined) add('recipient_person_id', normalizedData.recipient_person_id)
      if (normalizedData.job_number !== undefined) add('job_number', normalizedData.job_number || null)
      if (normalizedData.expected_completion_date !== undefined) {
        add('expected_completion_date', normalizedData.expected_completion_date)
      }
      if (normalizedData.repair_notes !== undefined) add('repair_notes', normalizedData.repair_notes || null)
      if (normalizedData.repair_photo_url !== undefined) add('repair_photo_url', normalizedData.repair_photo_url || null)
      if (
        normalizedData.job_number !== undefined ||
        normalizedData.expected_completion_date !== undefined ||
        normalizedData.repair_notes !== undefined ||
        normalizedData.repair_photo_url !== undefined
      ) {
        clauses.push('repair_updated_at = CURRENT_TIMESTAMP')
      }

      clauses.push('updated_at = CURRENT_TIMESTAMP')
      values.push(id)
      return {
        text: `UPDATE actions SET ${clauses.join(', ')} WHERE id = $${values.length} RETURNING *`,
        values,
        count: clauses.length,
      }
    }

    const updateQuery = buildUpdateQuery()

    if (updateQuery.count === 1) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const result = await sql.query(updateQuery.text, updateQuery.values)

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: 'Action not found' },
        { status: 404 }
      )
    }

    if (viewer.repairsContact) {
      await recordRepairsProgress({
        actionId: id,
        authorEmail: viewer.email,
        note: normalizedData.repair_notes,
        statusBefore: previousStatus || existing.status || null,
        statusAfter: normalizedData.status || previousStatus || existing.status || null,
        photoUrl: normalizedData.repair_photo_url,
      })
      const progress = await listRepairsProgress([id])
      return NextResponse.json({ ...result.rows[0], progress })
    }

    return NextResponse.json(result.rows[0])
  } catch (error) {
    const message = error?.message || String(error)
    if (isRecipientPersonFkError(error)) {
      return NextResponse.json({ error: ISSUE_RECIPIENT_UNAVAILABLE_MESSAGE }, { status: 400 })
    }
    console.error('Error updating action:', { error: message, action_id: id, payload: debugPayload })
    return NextResponse.json(
      { error: message, details: message },
      { status: 500 }
    )
  }
}
