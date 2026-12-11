import { loadSchedule, loadWalkaboutInspections, scheduleTablesReady, tablesMissingError, withScheduleClient } from './store.js'
import { buildPmgReport } from './pmg-report.js'
import { londonToday } from './financial-year.js'

async function loadActions(client, inspectionIds) {
  if (!inspectionIds.length) return []
  const completed = await client.query(`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'actions' AND column_name = 'completed_at'
  `)
  const completedSql = completed.rows.length ? 'a.completed_at' : 'NULL::timestamptz AS completed_at'
  const result = await client.query(`
    SELECT a.id, a.inspection_id, a.question_id, a.category, a.title, a.section_name, a.description,
           a.status, a.superseded_by, a.created_at, a.updated_at, ${completedSql}, a.repair_notes,
           a.block_id, a.location
    FROM actions a
    WHERE a.inspection_id = ANY($1::text[])
  `, [inspectionIds])
  return result.rows.map((row) => ({
    id: row.id,
    inspectionId: row.inspection_id,
    questionId: row.question_id,
    category: row.category,
    title: row.title,
    sectionName: row.section_name,
    description: row.description,
    status: row.status,
    supersededBy: row.superseded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    repairNotes: row.repair_notes,
    blockId: row.block_id,
    location: row.location,
  }))
}

export async function loadPmgReport(client, filters) {
  if (!(await scheduleTablesReady(client))) tablesMissingError()
  const schedule = await loadSchedule(client)
  const inspections = await loadWalkaboutInspections(client)
  const actions = await loadActions(client, inspections.map((inspection) => inspection.id))
  return buildPmgReport({
    visits: schedule.visits,
    locations: schedule.locations,
    matches: schedule.matches,
    inspections,
    actions,
    today: filters.today || londonToday(),
    ...filters,
  })
}

export async function walkaboutPerformanceReport(filters) {
  return withScheduleClient((client) => loadPmgReport(client, filters))
}
