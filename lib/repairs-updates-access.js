/**
 * Read access for the Repairs Updates tab.
 * Caretakers and housing officers see repairs from inspections they personally
 * submitted. The same block, a recipient assignment, or an analytics team does
 * not add another person's repair. The Repairs team keeps its mailbox queue.
 */

import { identityOwnsInspection } from './own-record-scope.js'
import { normalizeActionListStatus, sqlActionListStatusFilter } from './action-list-filters.js'

export const REPAIRS_UPDATES_PAGE_SIZE = 25

export const REPAIRS_UPDATE_STATUS_KEYS = ['active', 'open', 'in_progress', 'completed', 'closed', 'all']

/** Full accessible totals. Search, the selected status, and an inspection link are not included. */
export function repairsUpdatesStatusCountColumns() {
  return REPAIRS_UPDATE_STATUS_KEYS.map((status) => {
    const filter = sqlActionListStatusFilter(status, 'a')
    return `COUNT(*) FILTER (WHERE ${filter})::int AS "${status}"`
  }).join(', ')
}

export function emptyRepairsStatusTotals() {
  return { active: 0, open: 0, in_progress: 0, completed: 0, closed: 0, all: 0 }
}

export const REPAIR_RECORD_SQL = `
  (
    lower(COALESCE(a.category, '')) IN ('repair', 'repairs')
    OR lower(COALESCE(a.category, '')) LIKE '%repair%'
    OR lower(COALESCE(a.section_name, '')) LIKE '%repair%'
    OR lower(COALESCE(a.title, '')) LIKE '%repair%'
    OR lower(COALESCE(a.description, '')) LIKE '%repair%'
    OR lower(COALESCE(a.comment, '')) LIKE '%repair%'
    OR lower(COALESCE(i.type, '')) = 'repairs_inspector'
    OR lower(COALESCE(i.template_id, '')) = 'repairs_inspector_direct'
  )`.trim()

const INSPECTION_WRITE_FIELDS = [
  'comment',
  'description',
  'title',
  'category',
  'section_id',
  'question_id',
  'recipient_person_id',
  'priority',
]

export function repairsUpdatesReadRole(normalizedRole) {
  if (normalizedRole === 'caretaker' || normalizedRole === 'housing_officer') return normalizedRole
  return null
}

/** Privileged staff keep the update form. Caretakers, housing officers, and Repairs Contact do not update from this tab. */
export function repairsUpdatesCanUpdate(normalizedRole, privileged = false) {
  if (privileged) return true
  if (normalizedRole === 'caretaker' || normalizedRole === 'housing_officer' || normalizedRole === 'repairs_contact') {
    return false
  }
  return true
}

export function canReadPersonallyRaisedRepair(identity, inspectorId) {
  return identityOwnsInspection(identity, inspectorId)
}

/** Inspector match only. No recipient, block, or team clause, and no date cutoff. */
export function raisedRepairVisibilitySql(identity, { inspectionAlias = 'i', startIndex = 1 } = {}) {
  const inspectorIds = [
    ...new Set(
      (identity?.inspectorMatchValues || [])
        .map((value) => String(value || '').trim().toLowerCase())
        .filter(Boolean)
    ),
  ]
  if (!inspectorIds.length) return { sql: 'FALSE', params: [] }
  return {
    sql: `lower(trim(COALESCE(${inspectionAlias}.inspector_id, ''))) = ANY($${startIndex}::text[])`,
    params: [inspectorIds],
  }
}

/**
 * Caretakers can still save inspection answers. They cannot file a repair
 * progress update (notes, photo, or a status-only change).
 */
export function caretakerRepairProgressRejection(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const keys = Object.keys(body)
  if (keys.some((key) => key === 'repair_notes' || key === 'repair_photo_url')) {
    return 'Caretakers can read repair updates. The Repairs team records them.'
  }
  const progressOnly =
    keys.some((key) => key === 'status' || key === 'job_number' || key === 'expected_completion_date') &&
    !keys.some((key) => INSPECTION_WRITE_FIELDS.includes(key))
  if (progressOnly) return 'Caretakers can read repair updates. The Repairs team records them.'
  return null
}

export function buildRepairsUpdatesWhere({
  visibilitySql,
  status = 'active',
  search = '',
  inspectionId = '',
  startIndex = 1,
} = {}) {
  const clauses = []
  if (visibilitySql) clauses.push(`(${visibilitySql})`)
  clauses.push(REPAIR_RECORD_SQL)
  clauses.push(sqlActionListStatusFilter(status, 'a'))
  const params = []
  let n = startIndex - 1
  const placeholder = (value) => {
    params.push(value)
    n += 1
    return `$${n}`
  }
  const rawSearch = String(search || '').trim()
  if (rawSearch) {
    const like = `%${rawSearch.replace(/[%_\\]/g, '\\$&')}%`
    const text = placeholder(like)
    clauses.push(
      `(COALESCE(a.title, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(a.description, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(a.comment, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(a.location, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(i.title, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(e.name, '') ILIKE ${text} ESCAPE '\\' OR COALESCE(b.name, '') ILIKE ${text} ESCAPE '\\')`
    )
  }
  const inspection = String(inspectionId || '').trim()
  if (inspection) clauses.push(`a.inspection_id = ${placeholder(inspection)}`)
  return { sql: clauses.join(' AND '), params, status: normalizeActionListStatus(status) }
}

const LIST_FROM = `
  FROM actions a
  LEFT JOIN inspections i ON i.id = a.inspection_id
  LEFT JOIN estates e ON e.id = i.estate_id
  LEFT JOIN blocks b ON b.id = COALESCE(a.block_id, i.block_id)
  LEFT JOIN people p ON p.id = a.recipient_person_id
`

export function repairsUpdatesStatements({
  visibility,
  status = 'active',
  search = '',
  inspectionId = '',
  page = 1,
  pageSize = REPAIRS_UPDATES_PAGE_SIZE,
  actionId = '',
} = {}) {
  const visibilitySql = visibility?.sql || 'FALSE'
  const visibilityParams = Array.isArray(visibility?.params) ? visibility.params : []
  const listWhere = buildRepairsUpdatesWhere({
    visibilitySql,
    status,
    search,
    inspectionId,
    startIndex: visibilityParams.length + 1,
  })
  const listParams = [...visibilityParams, ...listWhere.params]
  const size = Math.min(100, Math.max(1, Number(pageSize) || REPAIRS_UPDATES_PAGE_SIZE))
  const requestedPage = Math.max(1, Number(page) || 1)
  const progressWhere = buildRepairsUpdatesWhere({
    visibilitySql,
    status: 'in_progress',
    startIndex: visibilityParams.length + 1,
  })
  const progressParams = [...visibilityParams, ...progressWhere.params]
  const direct = String(actionId || '').trim()
    ? buildRepairsUpdatesWhere({
        visibilitySql,
        status: 'all',
        startIndex: visibilityParams.length + 1,
      })
    : null
  const directIdIndex = direct ? visibilityParams.length + direct.params.length + 1 : 0
  return {
    from: LIST_FROM,
    listWhere: listWhere.sql,
    listParams,
    progressWhere: progressWhere.sql,
    progressParams,
    directWhere: direct ? `a.id = $${directIdIndex} AND ${direct.sql}` : '',
    directParams: direct ? [...visibilityParams, ...direct.params, String(actionId).trim()] : [],
    status: listWhere.status,
    page: requestedPage,
    pageSize: size,
  }
}
