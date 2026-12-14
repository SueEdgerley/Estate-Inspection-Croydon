/**
 * Non-production proof for the walkabout migration and import.
 * Refuses any Neon or live host. Does not read DATABASE_URL from the environment.
 *
 * node scripts/walkabout-schedule-local-proof.mjs <workbook.xlsx> <blocks.csv> <local-postgres-url>
 */
import fs from 'node:fs'
import pg from 'pg'
import { parse } from 'csv-parse/sync'
import { rearrangeVisit, cancelVisit, linkLocationBlock, buildExternalCompletion } from '../lib/walkabout-schedule/decisions.js'
import { planScheduleImport } from '../lib/walkabout-schedule/import-plan.js'
import { groupStandardRecords } from '../lib/walkabout-schedule/group-schedule.js'
import {
  applyImportReversal,
  applySchedulePlan,
  insertMatch,
  loadImport,
  loadSchedule,
  saveLocationLink,
  saveVisit,
} from '../lib/walkabout-schedule/store.js'
import { planImportReversal } from '../lib/walkabout-schedule/reverse-import.js'
import { readScheduleWorkbook } from '../lib/walkabout-schedule/workbook.js'

let sequence = 0
function createId(prefix) {
  sequence += 1
  return `${prefix}_local_${sequence}`
}

const [workbookPath, blocksPath, connectionString] = process.argv.slice(2)
if (!workbookPath || !blocksPath || !connectionString) {
  console.error('Usage: node scripts/walkabout-schedule-local-proof.mjs <workbook.xlsx> <blocks.csv> <local-postgres-url>')
  process.exit(1)
}

const hostname = new URL(connectionString).hostname
const blocked = ['neon.tech', 'ep-morning-hill', 'ep-dark-thunder']
if (blocked.some((marker) => hostname.includes(marker)) || !['localhost', '127.0.0.1'].includes(hostname)) {
  console.error(`Refusing to run against ${hostname}. This proof is local PostgreSQL only.`)
  process.exit(1)
}

const csv = fs.readFileSync(blocksPath, 'utf8').replace(/^\uFEFF/, '')
const records = parse(csv, { columns: true, skip_empty_lines: true, relax_column_count: true })
const blocks = records.map((row, index) => {
  const nameKey = Object.keys(row).find((key) => key.replace(/^\uFEFF/, '').trim().toLowerCase().startsWith('name'))
  const postcodeKey = Object.keys(row).find((key) => key.trim().toLowerCase().startsWith('postcode'))
  return {
    id: `csv_${index + 1}`,
    name: String(row[nameKey] || '').trim(),
    postcode: String(row[postcodeKey] || '').trim(),
    active: true,
  }
}).filter((block) => block.name)

const client = new pg.Client({ connectionString })
await client.connect()
const proof = {}
try {
  await client.query('DROP SCHEMA public CASCADE')
  await client.query('CREATE SCHEMA public')
  await client.query(`
    CREATE TABLE estates (id VARCHAR(255) PRIMARY KEY, name TEXT);
    CREATE TABLE blocks (
      id VARCHAR(255) PRIMARY KEY,
      name TEXT,
      postcode TEXT,
      active BOOLEAN DEFAULT true,
      estate_id VARCHAR(255)
    );
    CREATE TABLE inspections (id VARCHAR(255) PRIMARY KEY, status TEXT);
    CREATE TABLE inspection_answers (
      id VARCHAR(255) PRIMARY KEY,
      inspection_id VARCHAR(255),
      question_id TEXT,
      answer_text TEXT
    );
  `)
  await client.query(`INSERT INTO inspections (id, status) VALUES ('insp_historical', 'submitted')`)
  const migration = fs.readFileSync(new URL('../prisma/migrations/20261211140000_walkabout_schedule/migration.sql', import.meta.url), 'utf8')
  await client.query(migration)
  proof.scheduleTables = (await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name LIKE 'walkabout_schedule_%'
    ORDER BY table_name
  `)).rows.map((row) => row.table_name)
  for (const block of blocks) {
    await client.query('INSERT INTO blocks (id, name, postcode, active) VALUES ($1, $2, $3, true)', [block.id, block.name, block.postcode])
  }

  const grouped = await readScheduleWorkbook(fs.readFileSync(workbookPath), blocks)
  const firstPlan = planScheduleImport({ incomingVisits: grouped.visits, createId })
  const importA = await applySchedulePlan(client, {
    plan: firstPlan,
    summary: { counts: { visitsToCreate: firstPlan.createVisits.length, locationsToCreate: firstPlan.createLocations.length } },
    fileName: 'legacy-schedule.xlsx',
    importedBy: 'local-proof',
    sourceType: grouped.kind,
  })
  proof.afterSave = await counts(client)

  const saved = await loadSchedule(client)
  const abbeyVisit = saved.visits.find((visit) => visit.meetingPoint && visit.meetingPoint.includes('Patridge'))
  const moved = rearrangeVisit(abbeyVisit, {
    scheduledDate: '2026-08-03',
    note: 'Local proof',
    by: 'local-proof',
    now: '2026-12-11T12:00:00.000Z',
  })
  await saveVisit(client, moved)
  const cancelTarget = saved.visits.find((visit) => visit.id !== abbeyVisit.id && visit.status === 'scheduled')
  const cancelled = cancelVisit(cancelTarget, { note: 'Local proof', by: 'local-proof', now: '2026-12-11T12:00:00.000Z' })
  await saveVisit(client, cancelled)
  const linkTarget = saved.locations.find((location) => !location.blockId)
  const linked = linkLocationBlock(linkTarget, blocks[0], { by: 'local-proof', now: '2026-12-11T12:00:00.000Z' })
  await saveLocationLink(client, linkTarget.id, linked.changes)
  const completionTarget = saved.locations.find((location) => location.id !== linkTarget.id && location.visitId !== abbeyVisit.id && location.visitId !== cancelTarget.id)
  const completion = buildExternalCompletion({
    locationId: completionTarget.id,
    completedOn: '2026-07-22',
    evidenceNote: 'Local proof evidence note.',
    recordedBy: 'local-proof',
    now: '2026-12-11T12:00:00.000Z',
  })
  await insertMatch(client, completion)

  const reloaded = await loadSchedule(client)
  const secondPlan = planScheduleImport({
    incomingVisits: grouped.visits,
    existingVisits: reloaded.visits,
    existingLocations: reloaded.locations,
    createId,
  })
  await applySchedulePlan(client, {
    plan: secondPlan,
    summary: { counts: { visitsToCreate: secondPlan.createVisits.length, locationsToCreate: secondPlan.createLocations.length } },
    fileName: 'legacy-schedule-reimport.xlsx',
    importedBy: 'local-proof',
    sourceType: grouped.kind,
  })
  const afterReimport = await loadSchedule(client)
  const movedRow = afterReimport.visits.find((visit) => visit.id === abbeyVisit.id)
  const cancelledRow = afterReimport.visits.find((visit) => visit.id === cancelTarget.id)
  const linkedRow = afterReimport.locations.find((location) => location.id === linkTarget.id)
  const completionRow = afterReimport.matches.find((match) => match.locationId === completionTarget.id && match.reviewState === 'confirmed')
  proof.reimport = {
    createdVisits: secondPlan.createVisits.length,
    createdLocations: secondPlan.createLocations.length,
    keptRearranged: secondPlan.warnings.some((warning) => warning.type === 'kept_rearranged_date'),
    keptCancelled: secondPlan.warnings.some((warning) => warning.type === 'kept_cancelled_visit'),
    scheduledDate: movedRow.scheduledDate,
    originalScheduledDate: movedRow.originalScheduledDate,
    cancelledStatus: cancelledRow.status,
    manualBlockId: linkedRow.blockId,
    manualMethod: linkedRow.blockMatchMethod,
    confirmedCompletion: Boolean(completionRow),
    counts: await counts(client),
  }

  const extra = groupStandardRecords([{
    rowNumber: 2,
    walkaboutId: 'WB-2027-9000',
    blockId: blocks[0].id,
    address: blocks[0].name,
    postcode: blocks[0].postcode,
    date: '2027-05-11',
    startTime: '10:00',
    meetingPoint: 'Local proof gate',
    officer: 'Vacant',
  }], blocks)
  const extraPlan = planScheduleImport({
    incomingVisits: extra.visits,
    existingVisits: afterReimport.visits,
    existingLocations: afterReimport.locations,
    createId,
  })
  const importB = await applySchedulePlan(client, {
    plan: extraPlan,
    summary: { counts: { visitsToCreate: extraPlan.createVisits.length, locationsToCreate: extraPlan.createLocations.length } },
    fileName: 'extra-schedule.xlsx',
    importedBy: 'local-proof',
    sourceType: 'standard_template',
  })
  proof.afterExtra = await counts(client)
  const beforeReverseB = await loadSchedule(client)
  const recordB = await loadImport(client, importB)
  const reversalB = planImportReversal({
    journal: recordB.summary.journal,
    visits: beforeReverseB.visits,
    locations: beforeReverseB.locations,
    matches: beforeReverseB.matches,
  })
  await applyImportReversal(client, { importId: importB, reversal: reversalB, summary: recordB.summary, by: 'local-proof' })
  const afterReverseB = await loadSchedule(client)
  proof.reverseExtra = {
    deletedVisits: reversalB.deleteVisitIds.length,
    deletedLocations: reversalB.deleteLocationIds.length,
    legacyVisitsRemain: afterReverseB.visits.some((visit) => visit.id === abbeyVisit.id),
    extraVisitRemains: afterReverseB.visits.some((visit) => visit.walkaboutCode === 'WB-2027-9000'),
    counts: await counts(client),
  }

  const recordA = await loadImport(client, importA)
  const current = await loadSchedule(client)
  const reversalA = planImportReversal({
    journal: recordA.summary.journal,
    visits: current.visits,
    locations: current.locations,
    matches: current.matches,
  })
  await applyImportReversal(client, { importId: importA, reversal: reversalA, summary: recordA.summary, by: 'local-proof' })
  const remaining = await loadSchedule(client)
  proof.reverseOriginal = {
    deletedVisits: reversalA.deleteVisitIds.length,
    deletedLocations: reversalA.deleteLocationIds.length,
    rearrangedRemains: remaining.visits.some((visit) => visit.id === abbeyVisit.id && visit.scheduledDate === '2026-08-03'),
    cancelledRemains: remaining.visits.some((visit) => visit.id === cancelTarget.id && visit.status === 'cancelled'),
    manualLinkRemains: remaining.locations.some((location) => location.id === linkTarget.id && location.blockMatchMethod === 'manual'),
    completionRemains: remaining.matches.some((match) => match.locationId === completionTarget.id && match.reviewState === 'confirmed'),
    remainingVisits: remaining.visits.length,
    remainingLocations: remaining.locations.length,
  }
  proof.historicalInspection = (await client.query(`SELECT id, status FROM inspections`)).rows
  console.log(JSON.stringify(proof, null, 2))
} finally {
  await client.end()
}

async function counts(client) {
  const visits = await client.query('SELECT COUNT(*)::int AS n FROM walkabout_schedule_visits')
  const locations = await client.query('SELECT COUNT(*)::int AS n FROM walkabout_schedule_locations')
  return { visits: visits.rows[0].n, locations: locations.rows[0].n }
}
