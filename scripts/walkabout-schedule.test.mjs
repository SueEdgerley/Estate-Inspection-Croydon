/**
 * Walkabout schedule: legacy import, stable IDs, matching, and quarterly figures.
 * Run: node --test scripts/walkabout-schedule.test.mjs
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { matchBlock } from '../lib/walkabout-schedule/block-match.js'
import { similarMeetingPoint } from '../lib/walkabout-schedule/meeting-points.js'
import { groupLegacyOccurrences, groupStandardRecords } from '../lib/walkabout-schedule/group-schedule.js'
import { planScheduleImport, visitWasRearranged } from '../lib/walkabout-schedule/import-plan.js'
import { assemblePreview } from '../lib/walkabout-schedule/preview.js'
import { mergeMatchProposals, proposeInspectionMatches } from '../lib/walkabout-schedule/match-inspections.js'
import { importJournal, planImportReversal } from '../lib/walkabout-schedule/reverse-import.js'
import { buildQuarterReport, visitPerformance } from '../lib/walkabout-schedule/performance.js'
import { financialPeriodOf, financialQuarterRange } from '../lib/walkabout-schedule/financial-year.js'
import { parseLooseDate } from '../lib/walkabout-schedule/normalise.js'
import {
  buildExternalCompletion,
  cancelVisit,
  confirmProposedMatch,
  linkLocationBlock,
  rearrangeVisit,
  reviseExternalCompletion,
} from '../lib/walkabout-schedule/decisions.js'
import { competingMatchIds, confirmSelectionMessage } from '../lib/walkabout-schedule/review-matches.js'
import { storedColumnValue } from '../lib/walkabout-schedule/column-values.js'
import { buildStandardTemplateBuffer, readScheduleWorkbook } from '../lib/walkabout-schedule/workbook.js'
import { buildWebsiteExportRows } from '../lib/walkabout-schedule/website-export.js'
import { WEBSITE_COLUMNS } from '../lib/walkabout-schedule/constants.js'
import { planLocationSplit } from '../lib/walkabout-schedule/split-location.js'
import { blockOptions } from '../lib/walkabout-schedule/block-options.js'

const blocks = [
  { id: 'blk_abbey', name: 'Abbey Court 1-4 & 6-12', postcode: 'CR8 2EE', active: true },
  { id: 'blk_academy', name: 'Academy Gardens 1-61', postcode: 'CR0 6QH', active: true },
  { id: 'blk_addington', name: 'Addington Road', postcode: 'CR2 8LD', active: true },
]

function ids() {
  let n = 0
  return (prefix) => `${prefix}_${++n}`
}

function legacyOccurrence(overrides) {
  return {
    rowNumber: 2,
    slot: 1,
    address: 'Abbey Court 1-4 & 6-12',
    postcode: 'CR8 2EE',
    estateName: '',
    officer: 'Dominique Taylor',
    tom: 'Karen Reid',
    etm: 'Kimberley Morris',
    rio: 'Zoe Gaffney',
    date: '2026-07-22',
    startTime: '10:00',
    meetingRaw: 'Entrance to Patridge Knoll',
    meetingAlt: 'Entrance to Patridge Knoll',
    walkaboutCode: '',
    unparsedDate: false,
    ...overrides,
  }
}

describe('financial year', () => {
  it('uses April to March quarters', () => {
    assert.deepEqual(financialPeriodOf('2026-04-06'), { financialYearStart: 2026, quarter: 1, label: '2026/27 Q1' })
    assert.deepEqual(financialPeriodOf('2026-12-11'), { financialYearStart: 2026, quarter: 3, label: '2026/27 Q3' })
    assert.equal(financialQuarterRange(2026, 4).dateFrom, '2027-01-01')
    assert.equal(financialQuarterRange(2026, 4).dateTo, '2027-03-31')
  })

  it('reads spreadsheet dates stored as text or non-breaking spaces', () => {
    assert.equal(parseLooseDate('\u00a005/02/2027'), '2027-02-05')
    assert.equal(parseLooseDate('22/07/2026'), '2026-07-22')
  })
})

describe('legacy grouping', () => {
  it('groups variant meeting points into one visit and keeps a different place separate', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence({ address: 'Academy Gardens 1-61', postcode: 'CR0 6QH', meetingRaw: 'Entrance to Grosvernor Road block' }),
      legacyOccurrence({ rowNumber: 3, address: 'Academy Gardens 125-147', postcode: 'CR0 6QN', meetingRaw: 'Outside entrance to Grosvenor Road block' }),
      legacyOccurrence({ rowNumber: 4, address: 'Abbey Court 1-4 & 6-12', meetingRaw: 'Entrance to Partridge Knoll' }),
    ], blocks)
    assert.equal(grouped.visits.length, 2)
    const grosvenor = grouped.visits.find((visit) => visit.locations.length === 2)
    assert.equal(grosvenor.locations.length, 2)
    assert.ok(grosvenor.meetingPointVariants.length >= 2)
    assert.equal(grouped.visits.some((visit) => visit.meetingPoint.includes('Partridge')), true)
  })

  it('keeps vacant officer patches', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence({ officer: 'Vacant', meetingRaw: 'Amy Court' }),
    ], blocks)
    assert.equal(grouped.visits.length, 1)
    assert.equal(grouped.visits[0].housingOfficerName, 'Vacant')
    assert.equal(grouped.findings.vacantRows, 1)
  })

  it('reports a repeated address once', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence(),
      legacyOccurrence({ rowNumber: 9 }),
    ], blocks)
    assert.equal(grouped.visits[0].locations.length, 1)
    assert.equal(grouped.findings.duplicates.length, 1)
  })

  it('does not link an address when the postcode disagrees', () => {
    const match = matchBlock('Addington Road', 'CR0 5AQ', blocks)
    assert.equal(match.blockId, null)
    assert.equal(match.method, 'postcode_conflict')
  })

  it('uses a supplied walkabout ID instead of the meeting point', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence({ walkaboutCode: 'WB-KEEP-1', meetingRaw: 'Place A' }),
      legacyOccurrence({ rowNumber: 3, address: 'Academy Gardens 1-61', postcode: 'CR0 6QH', walkaboutCode: 'WB-KEEP-1', meetingRaw: 'Somewhere else entirely' }),
    ], blocks)
    assert.equal(grouped.visits.length, 1)
    assert.equal(grouped.visits[0].walkaboutCode, 'WB-KEEP-1')
    assert.equal(grouped.visits[0].locations.length, 2)
  })
})

describe('reimport and rearrangement', () => {
  it('does not create a second copy of the same legacy file', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence(),
      legacyOccurrence({ rowNumber: 3, address: 'Academy Gardens 1-61', postcode: 'CR0 6QH', meetingRaw: 'Entrance to Patridge Knoll' }),
    ], blocks)
    const first = planScheduleImport({ incomingVisits: grouped.visits, createId: ids() })
    assert.equal(first.createVisits.length, 1)
    assert.equal(first.createLocations.length, 2)
    const second = planScheduleImport({
      incomingVisits: grouped.visits,
      existingVisits: first.createVisits,
      existingLocations: first.createLocations,
      createId: ids(),
    })
    assert.equal(second.createVisits.length, 0)
    assert.equal(second.createLocations.length, 0)
    assert.equal(second.resolvedVisits[0].walkaboutCode, first.createVisits[0].walkaboutCode)
  })

  it('keeps the original date and walkabout ID when a visit is rearranged', () => {
    const visit = {
      id: 'wsv_1',
      walkaboutCode: 'WB-2026-0001',
      originalScheduledDate: '2026-10-20',
      scheduledDate: '2026-10-20',
      status: 'scheduled',
      eventLog: [],
    }
    const moved = rearrangeVisit(visit, { scheduledDate: '2027-01-20', note: 'Officer cover', by: 'admin@croydon.gov.uk', now: '2026-12-11T10:00:00.000Z' })
    assert.equal(moved.originalScheduledDate, '2026-10-20')
    assert.equal(moved.scheduledDate, '2027-01-20')
    assert.equal(moved.walkaboutCode, 'WB-2026-0001')
    assert.equal(moved.eventLog[0].action, 'rescheduled')
    assert.equal(visitWasRearranged(moved), true)

    const grouped = groupLegacyOccurrences([legacyOccurrence({ date: '2026-11-01' })], blocks)
    const plan = planScheduleImport({
      incomingVisits: grouped.visits.map((item) => ({ ...item, sourceKey: 'legacy-visit:same' })),
      existingVisits: [{ ...moved, sourceKey: grouped.visits[0].sourceKey }],
      existingLocations: [{
        id: 'wsl_1',
        visitId: 'wsv_1',
        sourceKey: grouped.visits[0].locations[0].sourceKey,
        address: 'Abbey Court 1-4 & 6-12',
        postcode: 'CR8 2EE',
        blockId: 'blk_abbey',
      }],
      createId: ids(),
    })
    assert.equal(plan.createVisits.length, 0)
    assert.ok(plan.warnings.some((warning) => warning.type === 'kept_rearranged_date'))
    assert.equal(plan.warnings.find((warning) => warning.type === 'kept_rearranged_date').originalScheduledDate, '2026-10-20')
  })
})

describe('inspection matching and overdue rules', () => {
  const visit = {
    id: 'wsv_1',
    walkaboutCode: 'WB-2026-0004',
    originalScheduledDate: '2026-11-01',
    scheduledDate: '2026-11-01',
    status: 'scheduled',
    housingOfficerName: 'Vacant',
  }
  const location = {
    id: 'wsl_1',
    visitId: 'wsv_1',
    address: 'Abbey Court 1-4 & 6-12',
    postcode: 'CR8 2EE',
    blockId: 'blk_abbey',
    active: true,
  }

  it('confirms one exact block-and-date match and leaves a near date unconfirmed', () => {
    const exact = proposeInspectionMatches({
      locations: [location],
      visits: [visit],
      inspections: [{
        id: 'ins_exact',
        status: 'submitted',
        submitted_at: '2026-11-01T15:00:00.000Z',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
      }],
    })
    assert.equal(exact[0].reviewState, 'confirmed')

    const near = proposeInspectionMatches({
      locations: [location],
      visits: [visit],
      inspections: [{
        id: 'ins_near',
        status: 'submitted',
        submitted_at: '2026-11-10T15:00:00.000Z',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
      }],
    })
    assert.equal(near[0].reviewState, 'proposed')
    assert.equal(near.length, 1)
  })

  it('does not count an unconfirmed match, and does not call a future visit overdue', () => {
    const matches = [{ id: 'm1', locationId: 'wsl_1', matchKind: 'inspection', reviewState: 'proposed', inspectionId: 'ins_near' }]
    assert.equal(visitPerformance(visit, [location], matches, '2026-12-11'), 'overdue')
    const future = { ...visit, originalScheduledDate: '2026-12-20', scheduledDate: '2026-12-20' }
    assert.equal(visitPerformance(future, [location], [], '2026-12-11'), 'not_yet_due')
    assert.equal(visitPerformance({ ...visit, scheduledDate: '2026-12-11' }, [location], [], '2026-12-11'), 'due_today')

    const report = buildQuarterReport({
      visits: [visit, future, {
        ...visit,
        id: 'wsv_moved',
        originalScheduledDate: '2026-10-01',
        scheduledDate: '2027-01-20',
      }],
      locations: [location, { ...location, id: 'wsl_future', visitId: 'wsv_1' }],
      matches: [],
      financialYearStart: 2026,
      quarter: 3,
      today: '2026-12-11',
    })
    assert.equal(report.overdue, 1)
    assert.equal(report.notYetDue, 1)
    assert.equal(report.rescheduled, 1)
    assert.equal(report.visits.some((item) => item.performance === 'overdue' && item.scheduledDate > '2026-12-11'), false)
  })

  it('lets one submitted walkabout complete only one scheduled block', () => {
    const proposals = proposeInspectionMatches({
      locations: [
        location,
        { ...location, id: 'wsl_2', address: 'Academy Gardens 1-61', blockId: 'blk_abbey' },
      ],
      visits: [visit],
      inspections: [{
        id: 'ins_exact',
        status: 'submitted',
        submitted_at: '2026-11-01',
        template_name: 'Estate Walkabout',
        block_id: 'blk_abbey',
      }],
    })
    assert.equal(proposals.filter((item) => item.reviewState === 'confirmed').length, 1)
  })

  it('flags a different housing officer or a nearby date for review, then allows confirm', () => {
    const namedVisit = { ...visit, housingOfficerName: 'Tina Chipchase' }
    const differentOfficer = proposeInspectionMatches({
      locations: [location],
      visits: [namedVisit],
      inspections: [{
        id: 'ins_other_officer',
        status: 'submitted',
        submitted_at: '2026-11-01T15:00:00.000Z',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
        inspector_name: 'Sam O Dongo',
      }],
    })
    assert.equal(differentOfficer.length, 1)
    assert.equal(differentOfficer[0].reviewState, 'proposed')
    assert.equal(differentOfficer[0].dateDeltaDays, 0)
    assert.match(differentOfficer[0].officerNote, /differs from the scheduled housing officer/i)
    assert.match(differentOfficer[0].reason, /same walkabout/i)

    const sameOfficer = proposeInspectionMatches({
      locations: [location],
      visits: [namedVisit],
      inspections: [{
        id: 'ins_same_officer',
        status: 'submitted',
        submitted_at: '2026-11-01T15:00:00.000Z',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
        inspector_name: 'Tina Chipchase',
      }],
    })
    assert.equal(sameOfficer[0].reviewState, 'confirmed')
    assert.equal(sameOfficer[0].officerNote, '')

    const nearby = proposeInspectionMatches({
      locations: [location],
      visits: [namedVisit],
      inspections: [{
        id: 'ins_nearby',
        status: 'submitted',
        submitted_at: '2026-11-08T15:00:00.000Z',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
        inspector_name: 'Tina Chipchase',
      }],
    })
    assert.equal(nearby[0].reviewState, 'proposed')
    assert.notEqual(nearby[0].dateDeltaDays, 0)
    assert.match(nearby[0].reason, /21 days/i)

    const proposed = {
      id: 'wsm_officer',
      locationId: 'wsl_1',
      matchKind: 'inspection',
      reviewState: 'proposed',
      inspectionId: 'ins_other_officer',
      dateDeltaDays: 0,
      completedOn: '',
      auditLog: [{ action: 'proposed', reason: differentOfficer[0].reason, officerNote: differentOfficer[0].officerNote }],
    }
    const confirmed = confirmProposedMatch(proposed, [proposed], { by: 'admin@example.com', now: '2026-12-14T12:00:00.000Z' })
    assert.equal(confirmed.match.reviewState, 'confirmed')
    assert.equal(confirmed.match.reviewedBy, 'admin@example.com')
    assert.equal(confirmed.match.auditLog.at(-1).action, 'confirmed')
    assert.equal(storedColumnValue('completed_on', confirmed.match.completedOn), null)
    assert.equal(storedColumnValue('reviewed_at', confirmed.match.reviewedAt), '2026-12-14T12:00:00.000Z')
  })

  it('keeps competing inspection matches out of a bulk confirm', () => {
    const matches = [
      { id: 'officer', locationId: 'wsl_1', inspectionId: 'ins_1', reviewState: 'proposed', matchKind: 'inspection' },
      { id: 'nearby', locationId: 'wsl_2', inspectionId: 'ins_2', reviewState: 'proposed', matchKind: 'inspection' },
      { id: 'choice_a', locationId: 'wsl_3', inspectionId: 'ins_3', reviewState: 'proposed', matchKind: 'inspection' },
      { id: 'choice_b', locationId: 'wsl_3', inspectionId: 'ins_4', reviewState: 'proposed', matchKind: 'inspection' },
      { id: 'shared_a', locationId: 'wsl_4', inspectionId: 'ins_5', reviewState: 'proposed', matchKind: 'inspection' },
      { id: 'shared_b', locationId: 'wsl_5', inspectionId: 'ins_5', reviewState: 'proposed', matchKind: 'inspection' },
    ]
    const competing = competingMatchIds(matches)
    assert.equal(competing.has('officer'), false)
    assert.equal(competing.has('nearby'), false)
    assert.equal(competing.has('choice_a'), true)
    assert.equal(competing.has('choice_b'), true)
    assert.equal(competing.has('shared_a'), true)
    assert.equal(competing.has('shared_b'), true)
    assert.equal(confirmSelectionMessage({
      confirmedCount: 2,
      skipped: [{ id: 'choice_a', reason: 'competing' }, { id: 'choice_b', reason: 'competing' }],
      failed: [{ id: 'nearby', error: 'This scheduled block already has a confirmed walkabout.' }],
    }), 'Confirmed 2 matches. 2 rows have another possible inspection and were left for individual review. 1 match was not saved. This scheduled block already has a confirmed walkabout.')
  })
})

describe('outside the app', () => {
  it('requires evidence and keeps an audit trail', () => {
    assert.throws(() => buildExternalCompletion({ locationId: 'wsl_1', completedOn: '2025-06-01', evidenceNote: '  ' }), /evidence/i)
    const recorded = buildExternalCompletion({
      locationId: 'wsl_1',
      completedOn: '01/06/2025',
      evidenceNote: 'Paper walkabout sheet held by the housing team.',
      evidenceReference: 'cabinet/2025/abbey.pdf',
      recordedBy: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    assert.equal(recorded.reviewState, 'confirmed')
    assert.equal(recorded.auditLog[0].action, 'recorded_external_completion')
    const revised = reviseExternalCompletion(recorded, {
      completedOn: '2025-06-02',
      evidenceNote: 'Corrected date from the signed sheet.',
      evidenceReference: 'cabinet/2025/abbey.pdf',
      recordedBy: 'admin@croydon.gov.uk',
      now: '2026-12-11T11:00:00.000Z',
    })
    assert.equal(revised.auditLog.length, 2)
    assert.equal(revised.auditLog[1].previous.evidenceNote, recorded.evidenceNote)
    assert.equal(visitPerformance(
      { id: 'wsv_1', status: 'scheduled', scheduledDate: '2025-06-01', originalScheduledDate: '2025-06-01' },
      [{ id: 'wsl_1', visitId: 'wsv_1', active: true }],
      [{ ...recorded, locationId: 'wsl_1' }],
      '2026-12-11'
    ), 'completed')
  })
})

describe('standard template and website export', () => {
  it('groups by walkabout ID even when meeting points differ', () => {
    const grouped = groupStandardRecords([
      { rowNumber: 2, walkaboutId: 'WB-2027-0008', blockId: 'blk_abbey', address: 'Abbey Court 1-4 & 6-12', postcode: 'CR8 2EE', date: '2027-05-04', officer: 'Vacant', meetingPoint: 'Gate A', startTime: '10:00' },
      { rowNumber: 3, walkaboutId: 'WB-2027-0008', blockId: 'blk_academy', address: 'Academy Gardens 1-61', postcode: 'CR0 6QH', date: '2027-05-04', officer: 'Vacant', meetingPoint: 'Gate B', startTime: '10:00' },
      { rowNumber: 4, walkaboutId: '', blockId: 'blk_abbey', address: 'Abbey Court 1-4 & 6-12', date: '', officer: '' },
      { rowNumber: 5, walkaboutId: '', blockId: 'blk_abbey', address: 'Abbey Court 1-4 & 6-12', date: '2027-05-04', officer: 'Vacant' },
    ], blocks)
    assert.equal(grouped.visits.length, 1)
    assert.equal(grouped.visits[0].locations.length, 2)
    assert.equal(grouped.findings.ignoredBlankRows.length, 1)
    assert.equal(grouped.findings.missingWalkaboutId.length, 1)
    assert.equal(grouped.visits[0].housingOfficerName, 'Vacant')
  })

  it('pre-populates block IDs and round-trips a filled template', async () => {
    const buffer = await buildStandardTemplateBuffer({
      blocks,
      staff: [{ name: 'Dominique Taylor', jobTitle: 'Housing Officer', email: 'dominique@example.com' }],
      financialYearStart: 2027,
    })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer)
    const schedule = workbook.getWorksheet('Schedule')
    const headers = schedule.getRow(1).values.slice(1)
    assert.ok(headers.includes('Walkabout ID'))
    assert.ok(headers.includes('Block ID'))
    assert.equal(schedule.getRow(2).getCell(2).value, 'blk_abbey')
    assert.equal(workbook.getWorksheet('Staff').getRow(2).getCell(1).value, 'Dominique Taylor')

    schedule.getRow(2).getCell(1).value = 'WB-2027-0100'
    schedule.getRow(2).getCell(6).value = '04/05/2027'
    schedule.getRow(2).getCell(9).value = 'Vacant'
    const filled = await workbook.xlsx.writeBuffer()
    const parsed = await readScheduleWorkbook(Buffer.from(filled), blocks)
    assert.equal(parsed.kind, 'standard_template')
    assert.equal(parsed.visits.length, 1)
    assert.equal(parsed.visits[0].walkaboutCode, 'WB-2027-0100')
    assert.equal(parsed.visits[0].locations[0].blockId, 'blk_abbey')
  })

  it('exports the council website columns and the walkabout IDs', () => {
    const rows = buildWebsiteExportRows({
      financialYearStart: 2026,
      visits: [
        { id: 'v1', walkaboutCode: 'WB-2026-0001', scheduledDate: '2026-07-22', originalScheduledDate: '2026-07-22', status: 'scheduled', startTime: '10:00', meetingPoint: 'Entrance', housingOfficerName: 'Vacant', tenancyOperationalManager: 'Karen Reid', estateTeamManager: 'Kimberley Morris', rioName: 'Zoe Gaffney' },
        { id: 'v2', walkaboutCode: 'WB-2026-0002', scheduledDate: '2026-10-20', originalScheduledDate: '2026-10-20', status: 'scheduled', startTime: '10:00', meetingPoint: 'Entrance', housingOfficerName: 'Vacant', tenancyOperationalManager: 'Karen Reid', estateTeamManager: 'Kimberley Morris', rioName: 'Zoe Gaffney' },
      ],
      locations: [
        { id: 'l1', visitId: 'v1', blockId: 'blk_abbey', address: 'Abbey Court 1-4 & 6-12', postcode: 'CR8 2EE', active: true },
        { id: 'l2', visitId: 'v2', blockId: 'blk_abbey', address: 'Abbey Court 1-4 & 6-12', postcode: 'CR8 2EE', active: true },
      ],
    })
    for (const header of WEBSITE_COLUMNS) assert.ok(rows.headers.includes(header))
    assert.equal(rows.rows[0]['Estate walkabout 1'], '22/07/2026')
    assert.equal(rows.rows[0]['Estate walkabout 2'], '20/10/2026')
    assert.equal(rows.rows[0]['Walkabout ID 1'], 'WB-2026-0001')
    assert.equal(rows.rows[0]['Walkabout ID 2'], 'WB-2026-0002')
    assert.equal(rows.rows[0]['Estate walkabout start time'], '10am')
  })
})

describe('meeting points that must stay apart', () => {
  it('treats spelling variants as the same point and different places as different', () => {
    assert.equal(similarMeetingPoint('Entrance to Grosvernor Road block', 'Entrance to Grosvenor Road block'), true)
    assert.equal(similarMeetingPoint('Entrance to Grosvenor Road block', 'Outside entrance to Grosvernor Road block'), true)
    assert.equal(similarMeetingPoint('Entrance to Partridge Knoll', 'Aspen Court car park'), false)
    assert.equal(similarMeetingPoint('Grasmere Road', 'Grosvenor Road'), false)
    assert.equal(similarMeetingPoint('Beulah Crescent', 'Beulah Crescent 1-6'), false)
    assert.equal(similarMeetingPoint('Aspen Court Road Car Park', 'Oaklea & Aspen Court Road Car Park'), false)
  })
})

describe('migration isolation', () => {
  it('creates only the four schedule tables', () => {
    const sql = fs.readFileSync(
      new URL('../prisma/migrations/20261211140000_walkabout_schedule/migration.sql', import.meta.url),
      'utf8'
    )
    for (const table of [
      'walkabout_schedule_imports',
      'walkabout_schedule_visits',
      'walkabout_schedule_locations',
      'walkabout_schedule_matches',
    ]) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`))
    }
    assert.doesNotMatch(sql, /ALTER TABLE/i)
    assert.match(sql, /walkabout_code/)
    assert.match(sql, /original_scheduled_date/)
  })
})

describe('preview assembly', () => {
  it('reports uncertain matches separately from exact ones', () => {
    const grouped = groupLegacyOccurrences([legacyOccurrence({ date: '2026-11-01' })], blocks)
    const preview = assemblePreview({
      grouped,
      inspections: [{
        id: 'ins_near',
        status: 'submitted',
        submitted_at: '2026-11-08',
        template_id: 'tpl_estate_walkabout_v1',
        block_id: 'blk_abbey',
      }],
      createId: ids(),
    })
    assert.equal(preview.proposals.confirmed, 0)
    assert.equal(preview.proposals.needsConfirmation, 1)
    assert.equal(preview.counts.vacantVisits, 0)
  })
})

describe('separate meeting points', () => {
  it('does not join a numbered meeting point to the shorter place name', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence({ address: 'Beulah Crescent 16-24', postcode: 'CR7 8HT', meetingRaw: 'Beulah Crescent' }),
      legacyOccurrence({ rowNumber: 3, address: 'Parchmore Road 1-9', postcode: 'CR7 8LU', meetingRaw: 'Beulah Crescent 1-6' }),
      legacyOccurrence({ rowNumber: 4, address: 'Aspen Court', postcode: 'CR0 6AB', meetingRaw: 'Aspen Court Road Car Park' }),
      legacyOccurrence({ rowNumber: 5, address: 'Kingsdown Avenue 106-112', postcode: 'CR0 6AD', meetingRaw: 'Oaklea & Aspen Court Road Car Park' }),
    ], blocks)
    assert.equal(grouped.visits.length, 4)
  })
})

describe('manual block link', () => {
  it('keeps an administrator link when the same legacy file is imported again', () => {
    const grouped = groupLegacyOccurrences([
      legacyOccurrence({ address: 'Pawsons Road', postcode: 'CR0 2QE', meetingRaw: 'Pawsons Road Car Park' }),
    ], blocks)
    assert.equal(grouped.visits[0].locations[0].blockId, null)
    const first = planScheduleImport({ incomingVisits: grouped.visits, createId: ids() })
    const linked = linkLocationBlock(first.createLocations[0], {
      id: 'blk_abbey',
      name: 'Abbey Court 1-4 & 6-12',
    }, { by: 'admin@croydon.gov.uk', now: '2026-12-11T10:00:00.000Z' })
    assert.equal(linked.changes.blockMatchMethod, 'manual')
    assert.equal(linked.changes.blockId, 'blk_abbey')
    assert.equal(linked.event.action, 'block_linked')
    const second = planScheduleImport({
      incomingVisits: grouped.visits,
      existingVisits: first.createVisits,
      existingLocations: [{ ...first.createLocations[0], ...linked.changes }],
      createId: ids(),
    })
    assert.equal(second.createLocations.length, 0)
    const update = second.updateLocations.find((item) => item.id === first.createLocations[0].id)
    assert.equal(update?.changes.blockId, undefined)
    assert.equal(update?.changes.blockMatchMethod, undefined)
  })
})

describe('template reimport', () => {
  it('downloads, completes, and imports the same template twice without new visits', async () => {
    const buffer = await buildStandardTemplateBuffer({ blocks, staff: [], financialYearStart: 2027 })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer)
    const schedule = workbook.getWorksheet('Schedule')
    assert.equal(schedule.getRow(2).getCell(2).value, 'blk_abbey')
    assert.equal(schedule.getRow(3).getCell(2).value, 'blk_academy')
    for (const rowNumber of [2, 3]) {
      schedule.getRow(rowNumber).getCell(1).value = 'WB-2027-0008'
      schedule.getRow(rowNumber).getCell(6).value = '04/05/2027'
      schedule.getRow(rowNumber).getCell(8).value = rowNumber === 2 ? 'Gate A' : 'Gate B'
      schedule.getRow(rowNumber).getCell(9).value = 'Vacant'
    }
    const parsed = await readScheduleWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()), blocks)
    assert.equal(parsed.kind, 'standard_template')
    assert.equal(parsed.visits.length, 1)
    assert.equal(parsed.visits[0].locations.length, 2)
    assert.deepEqual(parsed.visits[0].locations.map((location) => location.blockId).sort(), ['blk_abbey', 'blk_academy'])
    const first = planScheduleImport({ incomingVisits: parsed.visits, createId: ids() })
    const second = planScheduleImport({
      incomingVisits: parsed.visits,
      existingVisits: first.createVisits,
      existingLocations: first.createLocations,
      createId: ids(),
    })
    assert.equal(first.createVisits.length, 1)
    assert.equal(second.createVisits.length, 0)
    assert.equal(second.createLocations.length, 0)
  })
})

describe('reimport and reversal', () => {
  function sampleVisits() {
    return groupLegacyOccurrences([
      legacyOccurrence({ address: 'Abbey Court 1-4 & 6-12', postcode: 'CR8 2EE', meetingRaw: 'Entrance to Patridge Knoll' }),
      legacyOccurrence({
        address: 'Academy Gardens 1-61',
        postcode: 'CR0 6QH',
        date: '2026-07-23',
        officer: 'Eric Nyazenga',
        meetingRaw: 'Fisher Close',
      }),
      legacyOccurrence({
        address: 'Pawsons Road',
        postcode: 'CR0 2QE',
        date: '2026-08-04',
        officer: 'Vacant',
        meetingRaw: 'Pawsons Road Car Park',
      }),
    ], blocks).visits
  }

  it('keeps rearranged dates, cancellations, confirmed completions, and manual links on reimport', () => {
    const incoming = sampleVisits()
    const first = planScheduleImport({ incomingVisits: incoming, createId: ids() })
    const abbey = first.createVisits.find((visit) => visit.meetingPoint.includes('Patridge'))
    const academy = first.createVisits.find((visit) => visit.meetingPoint === 'Fisher Close')
    const rearranged = rearrangeVisit(abbey, {
      scheduledDate: '2026-08-01',
      note: 'Moved',
      by: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const cancelled = cancelVisit(academy, {
      note: 'No access',
      by: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const abbeyLocation = first.createLocations.find((location) => location.address.startsWith('Abbey Court'))
    const linked = linkLocationBlock(abbeyLocation, blocks[0], {
      by: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const visits = first.createVisits.map((visit) => {
      if (visit.id === rearranged.id) return rearranged
      if (visit.id === cancelled.id) return cancelled
      return visit
    })
    const locations = first.createLocations.map((location) => (
      location.id === abbeyLocation.id ? { ...location, ...linked.changes } : location
    ))
    const academyLocation = locations.find((location) => location.address.startsWith('Academy Gardens'))
    const completion = buildExternalCompletion({
      locationId: academyLocation.id,
      completedOn: '2026-07-23',
      evidenceNote: 'Paper sheet held by the housing officer.',
      recordedBy: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const second = planScheduleImport({
      incomingVisits: incoming,
      existingVisits: visits,
      existingLocations: locations,
      createId: ids(),
    })
    assert.equal(second.createVisits.length, 0)
    assert.equal(second.createLocations.length, 0)
    assert.equal(second.warnings.some((warning) => warning.type === 'kept_rearranged_date'), true)
    assert.equal(second.warnings.some((warning) => warning.type === 'kept_cancelled_visit'), true)
    assert.equal(second.updateVisits.some((update) => update.changes.scheduledDate), false)
    assert.equal(second.updateVisits.some((update) => update.changes.status), false)
    assert.equal(second.updateLocations.some((update) => update.changes.blockId), false)
    assert.equal(completion.reviewState, 'confirmed')
    const merge = mergeMatchProposals(
      [{ ...completion, id: 'wsm_1' }],
      proposeInspectionMatches({ locations, visits, inspections: [], existingMatches: [] })
    )
    assert.equal(merge.update.some((update) => update.id === 'wsm_1'), false)
    assert.equal(merge.retireProposed.includes('wsm_1'), false)
  })

  it('reverses one import without deleting another schedule or protected records', () => {
    const incoming = sampleVisits()
    const createId = ids()
    const first = planScheduleImport({ incomingVisits: incoming, createId })
    const journal = importJournal(first)
    const other = planScheduleImport({
      incomingVisits: groupStandardRecords([
        {
          rowNumber: 2,
          walkaboutId: 'WB-2027-0099',
          blockId: 'blk_addington',
          address: 'Addington Road',
          postcode: 'CR2 8LD',
          date: '2027-05-04',
          startTime: '10:00',
          meetingPoint: 'Front gate',
          officer: 'Vacant',
        },
      ], blocks).visits,
      existingVisits: first.createVisits,
      existingLocations: first.createLocations,
      createId,
    })
    const abbey = first.createVisits.find((visit) => visit.meetingPoint.includes('Patridge'))
    const academy = first.createVisits.find((visit) => visit.meetingPoint === 'Fisher Close')
    const pawsons = first.createVisits.find((visit) => visit.meetingPoint.includes('Pawsons'))
    const rearranged = rearrangeVisit(abbey, {
      scheduledDate: '2026-08-01',
      by: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const visits = first.createVisits.map((visit) => (visit.id === rearranged.id ? rearranged : visit)).concat(other.createVisits)
    const academyLocation = first.createLocations.find((location) => location.address.startsWith('Academy Gardens'))
    const linked = linkLocationBlock(academyLocation, blocks[1], {
      by: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const locations = first.createLocations.map((location) => (
      location.id === academyLocation.id ? { ...location, ...linked.changes } : location
    )).concat(other.createLocations)
    const abbeyLocation = locations.find((location) => location.address.startsWith('Abbey Court'))
    const completion = buildExternalCompletion({
      locationId: abbeyLocation.id,
      completedOn: '2026-07-22',
      evidenceNote: 'Completed on the paper round.',
      recordedBy: 'admin@croydon.gov.uk',
      now: '2026-12-11T10:00:00.000Z',
    })
    const reversal = planImportReversal({
      journal,
      visits,
      locations,
      matches: [{ ...completion, id: 'wsm_ext' }],
    })
    assert.equal(reversal.deleteVisitIds.includes(other.createVisits[0].id), false)
    assert.equal(reversal.deleteLocationIds.includes(other.createLocations[0].id), false)
    assert.equal(reversal.deleteVisitIds.includes(rearranged.id), false)
    assert.equal(reversal.deleteVisitIds.includes(academy.id), false)
    assert.equal(reversal.deleteVisitIds.includes(pawsons.id), true)
    assert.equal(reversal.deleteLocationIds.includes(abbeyLocation.id), false)
    assert.equal(reversal.deleteLocationIds.includes(academyLocation.id), false)
    assert.equal(reversal.kept.some((item) => item.type === 'kept_rearranged_date'), true)
    assert.equal(reversal.kept.some((item) => item.type === 'kept_confirmed_completion'), true)
    assert.equal(reversal.kept.some((item) => item.type === 'kept_manual_link'), true)
  })
})

describe('module boundaries', () => {
  it('restricts every schedule route to an administrator and does not write inspection tables', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const routes = []
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name === 'route.js') routes.push(full)
      }
    }
    walk(path.join(root, 'app/api/walkabout-schedule'))
    assert.ok(routes.length >= 8)
    for (const file of routes) {
      const source = fs.readFileSync(file, 'utf8')
      assert.match(source, /requireScheduleAdmin\(/)
    }
    const store = fs.readFileSync(path.join(root, 'lib/walkabout-schedule/store.js'), 'utf8')
    for (const statement of [
      'INSERT INTO inspections',
      'UPDATE inspections',
      'DELETE FROM inspections',
      'INSERT INTO actions',
      'UPDATE actions',
      'DELETE FROM actions',
      'INSERT INTO outbound_emails',
      'UPDATE outbound_emails',
    ]) {
      assert.equal(store.toLowerCase().includes(statement.toLowerCase()), false, statement)
    }
    assert.match(store, /FROM inspections i/)
  })
})

describe('splitting an unmatched location', () => {
  const catalogue = [
    { id: 'blk_1_11', name: 'Chertsey Crescent 1-11', postcode: 'CR0 0DA', active: true },
    { id: 'blk_13_17', name: 'Chertsey Crescent 13-17', postcode: 'CR0 0DA', active: true },
    { id: 'blk_wide', name: 'Chertsey Crescent 1-17', postcode: 'CR0 0DA', active: false },
  ]
  function sample() {
    const visit = {
      id: 'wsv_june',
      walkaboutCode: 'WB-2026-0100',
      originalScheduledDate: '2026-06-19',
      scheduledDate: '2026-06-19',
      startTime: '10:00',
      meetingPoint: 'Outside 7-17 The Lawns',
      housingOfficerName: 'Moriliat Abdul-Qadir',
      eventLog: [],
    }
    const october = {
      ...visit,
      id: 'wsv_october',
      walkaboutCode: 'WB-2026-0200',
      originalScheduledDate: '2026-10-19',
      scheduledDate: '2026-10-19',
    }
    const juneLocation = {
      id: 'wsl_june',
      visitId: visit.id,
      sourceKey: 'legacy:june',
      address: 'Chertsey Crescent 1-17',
      postcode: 'CR0 0DA',
      blockId: null,
      active: true,
      meetingPointRaw: 'Outside 7-17 The Lawns',
    }
    const octoberLocation = {
      ...juneLocation,
      id: 'wsl_october',
      visitId: october.id,
      sourceKey: 'legacy:october',
    }
    const brigstock = {
      id: 'wsl_brigstock',
      visitId: 'wsv_brigstock',
      sourceKey: 'legacy:brigstock',
      address: 'Brigstock Road 157-157J',
      postcode: 'CR7 7JB',
      blockId: null,
      active: true,
    }
    return { visit, october, juneLocation, octoberLocation, brigstock }
  }

  it('keeps one visit and two linked locations, including the original address in the history', () => {
    const { visit, october, juneLocation, octoberLocation, brigstock } = sample()
    let sequence = 0
    const plan = planLocationSplit({
      location: juneLocation,
      locations: [juneLocation, octoberLocation, brigstock],
      visits: [visit, october],
      catalogue,
      blockIds: ['blk_1_11', 'blk_13_17'],
      sameAddress: true,
      createId: (prefix) => `${prefix}_${++sequence}`,
      by: 'admin@example.com',
      now: '2026-12-14T12:00:00.000Z',
    })
    assert.equal(plan.dates.length, 2)
    assert.deepEqual(plan.dates.map((item) => item.scheduledDate), ['2026-06-19', '2026-10-19'])
    assert.equal(plan.dates.some((item) => item.originalAddress === 'Brigstock Road 157-157J'), false)
    for (const date of plan.dates) {
      assert.equal(date.meetingPoint, 'Outside 7-17 The Lawns')
      assert.equal(date.housingOfficerName, 'Moriliat Abdul-Qadir')
      assert.equal(date.startTime, '10:00')
      assert.equal(date.originalAddress, 'Chertsey Crescent 1-17')
      assert.deepEqual(date.locations.map((item) => item.address), [
        'Chertsey Crescent 1-11',
        'Chertsey Crescent 13-17',
      ])
    }
    assert.equal(plan.updateLocations.length, 2)
    assert.equal(plan.createLocations.length, 2)
    assert.equal(plan.visitUpdates.length, 2)
    for (const update of plan.visitUpdates) {
      assert.deepEqual(Object.keys(update.changes), ['eventLog'])
      const event = update.changes.eventLog.at(-1)
      assert.equal(event.action, 'location_split')
      assert.equal(event.originalAddress, 'Chertsey Crescent 1-17')
      assert.equal(event.originalPostcode, 'CR0 0DA')
    }
    assert.equal(plan.visitUpdates[0].changes.eventLog.at(-1).walkaboutCode, 'WB-2026-0100')
    assert.equal(visit.scheduledDate, '2026-06-19')
    assert.equal(visit.meetingPoint, 'Outside 7-17 The Lawns')
  })

  it('does not add the same locations again when the split is repeated', () => {
    const { visit, juneLocation } = sample()
    let sequence = 0
    const first = planLocationSplit({
      location: juneLocation,
      locations: [juneLocation],
      visits: [visit],
      catalogue,
      blockIds: ['blk_1_11', 'blk_13_17'],
      createId: (prefix) => `${prefix}_${++sequence}`,
      now: '2026-12-14T12:00:00.000Z',
    })
    const updated = { ...juneLocation, ...first.updateLocations[0].changes }
    const created = first.createLocations[0]
    const second = planLocationSplit({
      location: updated,
      locations: [updated, created],
      visits: [{ ...visit, eventLog: first.visitUpdates[0].changes.eventLog }],
      catalogue,
      blockIds: ['blk_1_11', 'blk_13_17'],
      createId: (prefix) => `${prefix}_${++sequence}`,
      now: '2026-12-14T12:05:00.000Z',
    })
    assert.equal(second.unchanged, true)
    assert.equal(second.updateLocations.length, 0)
    assert.equal(second.createLocations.length, 0)
    assert.equal(second.visitUpdates.length, 0)
    assert.equal(second.dates[0].locations.every((item) => item.action === 'already'), true)
  })

  it('rejects a single block and an inactive catalogue block', () => {
    const { visit, juneLocation } = sample()
    assert.throws(() => planLocationSplit({
      location: juneLocation,
      locations: [juneLocation],
      visits: [visit],
      catalogue,
      blockIds: ['blk_1_11'],
      createId: () => 'wsl_new',
    }), { code: 'BLOCK_REQUIRED' })
    assert.throws(() => planLocationSplit({
      location: juneLocation,
      locations: [juneLocation],
      visits: [visit],
      catalogue,
      blockIds: ['blk_1_11', 'blk_wide'],
      createId: () => 'wsl_new',
    }), { code: 'BLOCK_REQUIRED' })
  })
})

describe('block catalogue search', () => {
  const catalogue = []
  for (let index = 0; index < 40; index += 1) {
    catalogue.push({ id: `academy_${index}`, name: `Academy Gardens ${index}`, postcode: 'CR0 1AA', active: true })
  }
  catalogue.push(
    { id: 'brigstock_range', name: 'Brigstock Road 146-158B', postcode: 'CR7 7JB', active: true },
    { id: 'brigstock_exact', name: 'Brigstock Road 155-155A', postcode: 'CR7 7JB', active: true },
    { id: 'chertsey_inactive', name: 'Chertsey Crescent 1-17', postcode: 'CR0 0DA', active: false },
    { id: 'chertsey_active', name: 'Chertsey Crescent 1-11', postcode: 'CR0 0DA', active: true },
  )

  it('does not fill the dropdown with the first page of names', () => {
    assert.deepEqual(blockOptions(catalogue, ''), [])
    assert.deepEqual(blockOptions(catalogue, '   '), [])
  })

  it('searches the whole active catalogue by name or postcode', () => {
    assert.deepEqual(blockOptions(catalogue, 'brigstock').map((block) => block.name), [
      'Brigstock Road 146-158B',
      'Brigstock Road 155-155A',
    ])
    assert.equal(blockOptions(catalogue, 'CR77JB').length, 2)
    assert.deepEqual(blockOptions(catalogue, 'chertsey').map((block) => block.id), ['chertsey_active'])
  })

  it('returns every match when more than 30 blocks match', () => {
    assert.equal(blockOptions(catalogue, 'academy').length, 40)
  })
})

describe('cancelled visits', () => {
  it('are not overdue', () => {
    const cancelled = cancelVisit({
      id: 'wsv_1',
      walkaboutCode: 'WB-2026-0001',
      originalScheduledDate: '2026-06-01',
      scheduledDate: '2026-06-01',
      status: 'scheduled',
      eventLog: [],
    }, { note: 'Estate closed', by: 'admin', now: '2026-05-01T00:00:00.000Z' })
    assert.equal(cancelled.originalScheduledDate, '2026-06-01')
    const report = buildQuarterReport({
      visits: [cancelled],
      locations: [],
      matches: [],
      financialYearStart: 2026,
      quarter: 1,
      today: '2026-12-11',
    })
    assert.equal(report.cancelled, 1)
    assert.equal(report.overdue, 0)
    assert.equal(report.scheduled, 0)
  })
})
