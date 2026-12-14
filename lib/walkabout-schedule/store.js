import pg from 'pg'
import { getConnectionString } from '../db.js'
import { newScheduleId } from './ids.js'
import { importJournal } from './reverse-import.js'

const JSON_COLUMNS = new Set(['meeting_point_variants', 'event_log', 'audit_log', 'summary'])

const VISIT_COLUMNS = {
  sourceKey: 'source_key',
  legacyGroupKey: 'legacy_group_key',
  originalScheduledDate: 'original_scheduled_date',
  scheduledDate: 'scheduled_date',
  startTime: 'start_time',
  meetingPoint: 'meeting_point',
  meetingPointVariants: 'meeting_point_variants',
  housingOfficerName: 'housing_officer_name',
  tenancyOperationalManager: 'tenancy_operational_manager',
  estateTeamManager: 'estate_team_manager',
  rioName: 'rio_name',
  status: 'status',
  cancelNote: 'cancel_note',
  cancelledAt: 'cancelled_at',
  cancelledBy: 'cancelled_by',
  eventLog: 'event_log',
}

const LOCATION_COLUMNS = {
  visitId: 'visit_id',
  address: 'address',
  postcode: 'postcode',
  estateName: 'estate_name',
  blockId: 'block_id',
  sourceBlockRef: 'source_block_ref',
  blockMatchMethod: 'block_match_method',
  meetingPointRaw: 'meeting_point_raw',
  meetingPointAlt: 'meeting_point_alt',
  sourceRowNumber: 'source_row_number',
  legacySlot: 'legacy_slot',
}

const MATCH_COLUMNS = {
  reviewState: 'review_state',
  matchMethod: 'match_method',
  confidence: 'confidence',
  dateDeltaDays: 'date_delta_days',
  completedOn: 'completed_on',
  evidenceNote: 'evidence_note',
  evidenceReference: 'evidence_reference',
  recordedBy: 'recorded_by',
  recordedAt: 'recorded_at',
  reviewedBy: 'reviewed_by',
  reviewedAt: 'reviewed_at',
  auditLog: 'audit_log',
}

function isoDate(value) {
  if (!value) return ''
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, '0')
    const day = String(value.getDate()).padStart(2, '0')
    return `${value.getFullYear()}-${month}-${day}`
  }
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : ''
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

export function mapVisit(row) {
  return {
    id: row.id,
    walkaboutCode: row.walkabout_code,
    importId: row.import_id,
    sourceType: row.source_type,
    sourceKey: row.source_key,
    legacyGroupKey: row.legacy_group_key,
    originalScheduledDate: isoDate(row.original_scheduled_date),
    scheduledDate: isoDate(row.scheduled_date),
    startTime: row.start_time || '',
    meetingPoint: row.meeting_point || '',
    meetingPointVariants: asArray(row.meeting_point_variants),
    housingOfficerName: row.housing_officer_name || '',
    tenancyOperationalManager: row.tenancy_operational_manager || '',
    estateTeamManager: row.estate_team_manager || '',
    rioName: row.rio_name || '',
    status: row.status,
    cancelNote: row.cancel_note,
    cancelledAt: row.cancelled_at,
    cancelledBy: row.cancelled_by,
    eventLog: asArray(row.event_log),
  }
}

export function mapLocation(row) {
  return {
    id: row.id,
    visitId: row.visit_id,
    sourceKey: row.source_key,
    sourceRowNumber: row.source_row_number,
    legacySlot: row.legacy_slot,
    address: row.address,
    postcode: row.postcode || '',
    estateName: row.estate_name || '',
    blockId: row.block_id,
    sourceBlockRef: row.source_block_ref,
    blockMatchMethod: row.block_match_method,
    meetingPointRaw: row.meeting_point_raw || '',
    meetingPointAlt: row.meeting_point_alt || '',
    active: row.active !== false,
  }
}

export function mapMatch(row) {
  return {
    id: row.id,
    locationId: row.location_id,
    matchKind: row.match_kind,
    reviewState: row.review_state,
    inspectionId: row.inspection_id,
    matchMethod: row.match_method,
    confidence: row.confidence,
    dateDeltaDays: row.date_delta_days,
    completedOn: isoDate(row.completed_on),
    evidenceNote: row.evidence_note,
    evidenceReference: row.evidence_reference,
    recordedBy: row.recorded_by,
    recordedAt: row.recorded_at,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    auditLog: asArray(row.audit_log),
  }
}

export async function withScheduleClient(fn) {
  const connectionString = getConnectionString()
  if (!connectionString) {
    const error = new Error('No database connection is configured.')
    error.code = 'NO_DATABASE'
    throw error
  }
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

export async function scheduleTablesReady(client) {
  const result = await client.query(`SELECT to_regclass('public.walkabout_schedule_visits') AS name`)
  return Boolean(result.rows[0]?.name)
}

export function tablesMissingError() {
  const error = new Error('The walkabout schedule tables are not in this database yet. Apply the new migration outside production before importing or saving reviews.')
  error.code = 'TABLES_MISSING'
  throw error
}

async function updateColumns(client, table, id, changes, columns) {
  const sets = []
  const values = []
  for (const [key, value] of Object.entries(changes)) {
    const column = columns[key]
    if (!column) continue
    values.push(JSON_COLUMNS.has(column) ? JSON.stringify(value ?? []) : value)
    sets.push(`${column} = $${values.length}${JSON_COLUMNS.has(column) ? '::jsonb' : ''}`)
  }
  if (!sets.length) return
  values.push(id)
  sets.push('updated_at = NOW()')
  await client.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $${values.length}`, values)
}

export async function loadBlocks(client) {
  const result = await client.query(`
    SELECT b.id, b.name, b.postcode, b.active, COALESCE(e.name, '') AS estate_name
    FROM blocks b
    LEFT JOIN estates e ON e.id = b.estate_id
    ORDER BY b.name
  `)
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    postcode: row.postcode,
    active: row.active !== false,
    estateName: row.estate_name,
  }))
}

export async function loadStaff(client) {
  try {
    const result = await client.query(`
      SELECT name, email, job_title
      FROM people
      WHERE active IS DISTINCT FROM false
      ORDER BY name
    `)
    return result.rows
  } catch {
    return []
  }
}

export async function loadSchedule(client) {
  const visits = await client.query('SELECT * FROM walkabout_schedule_visits')
  const locations = await client.query('SELECT * FROM walkabout_schedule_locations')
  const matches = await client.query('SELECT * FROM walkabout_schedule_matches')
  const imports = await client.query('SELECT id, source_type, file_name, created_at, summary FROM walkabout_schedule_imports ORDER BY created_at DESC LIMIT 1')
  return {
    visits: visits.rows.map(mapVisit),
    locations: locations.rows.map(mapLocation),
    matches: matches.rows.map(mapMatch),
    latestImport: imports.rows[0]
      ? {
        id: imports.rows[0].id,
        sourceType: imports.rows[0].source_type,
        fileName: imports.rows[0].file_name,
        createdAt: imports.rows[0].created_at,
        summary: publicImportSummary(imports.rows[0].summary),
      }
      : null,
  }
}

export async function loadWalkaboutInspections(client) {
  const result = await client.query(`
    SELECT i.id, i.status, i.submitted_at, i.inspection_start_time, i.template_id, i.template_name,
           i.type, i.work_type, i.block_id, i.location_label, i.superseded_by, i.inspector_name,
           b.name AS block_name, b.postcode AS block_postcode,
           planned.answer_text AS planned_date,
           postcode_answer.answer_text AS answer_postcode
    FROM inspections i
    LEFT JOIN blocks b ON b.id = i.block_id
    LEFT JOIN LATERAL (
      SELECT answer_text FROM inspection_answers
      WHERE inspection_id = i.id AND question_id = 'ew_q_planned_date'
      LIMIT 1
    ) planned ON true
    LEFT JOIN LATERAL (
      SELECT answer_text FROM inspection_answers
      WHERE inspection_id = i.id AND question_id = 'ew_q_postcode'
      LIMIT 1
    ) postcode_answer ON true
    WHERE i.superseded_by IS NULL
      AND (
        i.template_id = 'tpl_estate_walkabout_v1'
        OR lower(COALESCE(i.type, '')) = 'estate_walkabout'
        OR lower(COALESCE(i.template_name, '')) = 'estate walkabout'
        OR i.work_type = 'housing_walkabout'
      )
  `)
  return result.rows
}

export async function applySchedulePlan(client, { plan, summary, fileName, importedBy, sourceType }) {
  await client.query('BEGIN')
  try {
    const importId = newScheduleId('wsi')
    const storedSummary = { ...summary, journal: importJournal(plan) }
    await client.query(
      `INSERT INTO walkabout_schedule_imports (id, source_type, file_name, imported_by, row_count, summary)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [importId, sourceType, fileName, importedBy, summary.counts?.locationsToCreate || 0, JSON.stringify(storedSummary)]
    )
    for (const visit of plan.createVisits) {
      await client.query(
        `INSERT INTO walkabout_schedule_visits (
          id, walkabout_code, import_id, source_type, source_key, legacy_group_key,
          original_scheduled_date, scheduled_date, start_time, meeting_point, meeting_point_variants,
          housing_officer_name, tenancy_operational_manager, estate_team_manager, rio_name, status, event_log
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17::jsonb
        )`,
        [
          visit.id,
          visit.walkaboutCode,
          importId,
          visit.sourceType,
          visit.sourceKey,
          visit.legacyGroupKey,
          visit.originalScheduledDate,
          visit.scheduledDate,
          visit.startTime,
          visit.meetingPoint,
          JSON.stringify(visit.meetingPointVariants || []),
          visit.housingOfficerName,
          visit.tenancyOperationalManager,
          visit.estateTeamManager,
          visit.rioName,
          visit.status,
          JSON.stringify(visit.eventLog || []),
        ]
      )
    }
    for (const update of plan.updateVisits) {
      await updateColumns(client, 'walkabout_schedule_visits', update.id, update.changes, VISIT_COLUMNS)
    }
    for (const location of plan.createLocations) {
      await client.query(
        `INSERT INTO walkabout_schedule_locations (
          id, visit_id, source_key, source_row_number, legacy_slot, address, postcode, estate_name,
          block_id, source_block_ref, block_match_method, meeting_point_raw, meeting_point_alt, active
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true)`,
        [
          location.id,
          location.visitId,
          location.sourceKey,
          location.sourceRowNumber,
          location.legacySlot,
          location.address,
          location.postcode,
          location.estateName,
          location.blockId,
          location.sourceBlockRef,
          location.blockMatchMethod,
          location.meetingPointRaw,
          location.meetingPointAlt,
        ]
      )
    }
    for (const update of plan.updateLocations) {
      await updateColumns(client, 'walkabout_schedule_locations', update.id, update.changes, LOCATION_COLUMNS)
    }
    await client.query('COMMIT')
    return importId
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

function publicImportSummary(summary) {
  if (!summary || typeof summary !== 'object') return null
  const { journal, ...rest } = summary
  return { ...rest, reversible: Boolean(journal) && summary.reversed !== true }
}

export async function loadImport(client, id) {
  const result = await client.query(
    'SELECT id, source_type, file_name, summary FROM walkabout_schedule_imports WHERE id = $1',
    [id]
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    id: row.id,
    sourceType: row.source_type,
    fileName: row.file_name,
    summary: row.summary,
  }
}

export async function applyImportReversal(client, { importId, reversal, summary, by }) {
  await client.query('BEGIN')
  try {
    for (const update of reversal.restoreVisits) {
      await updateColumns(client, 'walkabout_schedule_visits', update.id, update.changes, VISIT_COLUMNS)
    }
    for (const update of reversal.restoreLocations) {
      await updateColumns(client, 'walkabout_schedule_locations', update.id, update.changes, LOCATION_COLUMNS)
    }
    if (reversal.deleteLocationIds.length) {
      await client.query('DELETE FROM walkabout_schedule_locations WHERE id = ANY($1::text[])', [reversal.deleteLocationIds])
    }
    if (reversal.deleteVisitIds.length) {
      await client.query('DELETE FROM walkabout_schedule_visits WHERE id = ANY($1::text[])', [reversal.deleteVisitIds])
    }
    const reversalRecord = {
      at: new Date().toISOString(),
      by: by || '',
      deletedVisits: reversal.deleteVisitIds.length,
      deletedLocations: reversal.deleteLocationIds.length,
      restoredVisits: reversal.restoreVisits.length,
      restoredLocations: reversal.restoreLocations.length,
      kept: reversal.kept.length,
    }
    await client.query(
      'UPDATE walkabout_schedule_imports SET summary = $2::jsonb WHERE id = $1',
      [importId, JSON.stringify({ ...summary, reversed: true, reversal: reversalRecord })]
    )
    await client.query('COMMIT')
    return reversalRecord
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

function proposalAudit(proposal) {
  return [{
    at: new Date().toISOString(),
    action: proposal.reviewState === 'confirmed' ? 'auto_confirmed' : 'proposed',
    reason: proposal.reason || '',
    officerNote: proposal.officerNote || '',
  }]
}

export async function applyMatchMerge(client, merge) {
  await client.query('BEGIN')
  try {
    for (const proposal of merge.insert) {
      await client.query(
        `INSERT INTO walkabout_schedule_matches (
          id, location_id, match_kind, review_state, inspection_id, match_method, confidence,
          date_delta_days, audit_log
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
        [
          newScheduleId('wsm'),
          proposal.locationId,
          proposal.matchKind,
          proposal.reviewState,
          proposal.inspectionId,
          proposal.matchMethod,
          proposal.confidence,
          proposal.dateDeltaDays,
          JSON.stringify(proposalAudit(proposal)),
        ]
      )
    }
    for (const update of merge.update) {
      await updateColumns(client, 'walkabout_schedule_matches', update.id, {
        reviewState: update.changes.reviewState,
        matchMethod: update.changes.matchMethod,
        confidence: update.changes.confidence,
        dateDeltaDays: update.changes.dateDeltaDays,
        auditLog: proposalAudit(update.changes),
      }, MATCH_COLUMNS)
    }
    for (const id of merge.retireProposed) {
      await client.query(
        `DELETE FROM walkabout_schedule_matches WHERE id = $1 AND review_state = 'proposed'`,
        [id]
      )
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function saveMatch(client, match) {
  await updateColumns(client, 'walkabout_schedule_matches', match.id, {
    reviewState: match.reviewState,
    reviewedBy: match.reviewedBy,
    reviewedAt: match.reviewedAt,
    auditLog: match.auditLog,
    completedOn: match.completedOn,
    evidenceNote: match.evidenceNote,
    evidenceReference: match.evidenceReference,
    recordedBy: match.recordedBy,
    recordedAt: match.recordedAt,
  }, MATCH_COLUMNS)
}

export async function insertMatch(client, match) {
  const id = match.id || newScheduleId('wsm')
  await client.query(
    `INSERT INTO walkabout_schedule_matches (
      id, location_id, match_kind, review_state, inspection_id, match_method, confidence,
      date_delta_days, completed_on, evidence_note, evidence_reference, recorded_by, recorded_at, audit_log
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
    [
      id,
      match.locationId,
      match.matchKind,
      match.reviewState,
      match.inspectionId,
      match.matchMethod,
      match.confidence,
      match.dateDeltaDays,
      match.completedOn,
      match.evidenceNote,
      match.evidenceReference,
      match.recordedBy,
      match.recordedAt,
      JSON.stringify(match.auditLog || []),
    ]
  )
  return id
}

export async function saveLocationLink(client, locationId, changes) {
  await updateColumns(client, 'walkabout_schedule_locations', locationId, changes, LOCATION_COLUMNS)
}

export async function applyLocationSplit(client, plan, visits) {
  await client.query('BEGIN')
  try {
    for (const update of plan.updateLocations) {
      await updateColumns(client, 'walkabout_schedule_locations', update.id, update.changes, LOCATION_COLUMNS)
    }
    for (const location of plan.createLocations) {
      await client.query(
        `INSERT INTO walkabout_schedule_locations (
          id, visit_id, source_key, source_row_number, legacy_slot, address, postcode, estate_name,
          block_id, source_block_ref, block_match_method, meeting_point_raw, meeting_point_alt, active
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true)`,
        [
          location.id,
          location.visitId,
          location.sourceKey,
          location.sourceRowNumber,
          location.legacySlot,
          location.address,
          location.postcode,
          location.estateName,
          location.blockId,
          location.sourceBlockRef,
          location.blockMatchMethod,
          location.meetingPointRaw,
          location.meetingPointAlt,
        ]
      )
    }
    for (const update of plan.visitUpdates) {
      const visit = visits.find((item) => item.id === update.id)
      if (!visit) continue
      await saveVisit(client, { ...visit, eventLog: update.changes.eventLog })
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

export async function saveVisit(client, visit) {
  await updateColumns(client, 'walkabout_schedule_visits', visit.id, {
    scheduledDate: visit.scheduledDate,
    originalScheduledDate: visit.originalScheduledDate,
    status: visit.status,
    cancelNote: visit.cancelNote,
    cancelledAt: visit.cancelledAt,
    cancelledBy: visit.cancelledBy,
    eventLog: visit.eventLog,
  }, VISIT_COLUMNS)
}
