/**
 * Builds an example PMG report from sample figures.
 * Does not connect to a database.
 */
import fs from 'node:fs'
import { buildPmgReport } from '../lib/walkabout-schedule/pmg-report.js'
import { renderPmgPdf } from '../lib/walkabout-schedule/pmg-pdf.js'
import { renderPmgWorkbook } from '../lib/walkabout-schedule/pmg-workbook.js'

const today = '2026-12-11'
const visits = [
  ['WB-2401', '2026-10-07', '2026-10-07', 'scheduled', 'Officer A', 'Manager A', 'Manager B', 'Officer C', 'Abbey Court gate'],
  ['WB-2402', '2026-10-14', '2026-10-21', 'scheduled', 'Officer A', 'Manager A', 'Manager B', 'Officer C', 'Beulah Crescent'],
  ['WB-2403', '2026-10-20', '2026-10-20', 'scheduled', 'Officer B', 'Manager A', 'Manager B', 'Officer C', 'Church Road'],
  ['WB-2404', '2026-11-04', '2026-11-04', 'cancelled', 'Officer B', 'Manager A', 'Manager B', 'Officer C', 'Brigstock Road'],
  ['WB-2405', '2026-11-18', '2026-11-18', 'scheduled', 'Officer A', 'Manager A', 'Manager B', 'Officer C', 'Pawsons Road'],
  ['WB-2406', '2026-12-16', '2026-12-16', 'scheduled', 'Officer B', 'Manager A', 'Manager B', 'Officer C', 'Drayton Road'],
  ['WB-2408', '2026-12-02', '2026-12-02', 'scheduled', 'Officer A', 'Manager A', 'Manager B', 'Officer C', 'Abbey Court gate'],
  ['WB-2301', '2026-07-22', '2026-10-28', 'scheduled', 'Officer A', 'Manager A', 'Manager B', 'Officer C', 'Moved in from July'],
].map(([code, original, current, status, officer, tom, etm, rio, point]) => ({
  id: code,
  walkaboutCode: code,
  originalScheduledDate: original,
  scheduledDate: current,
  status,
  housingOfficerName: officer,
  tenancyOperationalManager: tom,
  estateTeamManager: etm,
  rioName: rio,
  meetingPoint: point,
}))

const locations = [
  ['l1', 'WB-2401', 'Abbey Court', 'b1'],
  ['l2', 'WB-2401', 'Abbey Court 2-8', 'b2'],
  ['l3', 'WB-2402', 'Beulah Crescent 1-6', 'b3'],
  ['l4', 'WB-2402', 'Beulah Crescent 7-12', 'b4'],
  ['l5', 'WB-2403', 'Church Road', 'b5'],
  ['l6', 'WB-2405', 'Pawsons Road', ''],
  ['l7', 'WB-2406', 'Drayton Road', 'b6'],
  ['l9', 'WB-2408', 'Abbey Court', 'b1'],
  ['l8', 'WB-2301', 'Grosvenor Road', 'b7'],
].map(([id, visitId, address, blockId]) => ({
  id, visitId, address, blockId, postcode: 'CR0 1AA', estateName: address.split(' ')[0], active: true,
}))

const matches = [
  { id: 'm1', locationId: 'l1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1' },
  { id: 'm2', locationId: 'l2', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1' },
  { id: 'm3', locationId: 'l3', reviewState: 'confirmed', matchKind: 'external', evidenceNote: 'Paper register signed by the officer.', completedOn: '2026-10-21' },
  { id: 'm4', locationId: 'l5', reviewState: 'proposed', matchKind: 'inspection', inspectionId: 'insp-9' },
  { id: 'm5', locationId: 'l9', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-2' },
]

const inspections = [
  { id: 'insp-1', status: 'submitted', type: 'estate_walkabout', submitted_at: '2026-10-07T15:00:00Z', location_label: 'Abbey Court', inspector_name: 'Officer A' },
  { id: 'insp-2', status: 'submitted', type: 'estate_walkabout', submitted_at: '2026-12-02T15:00:00Z', location_label: 'Abbey Court', inspector_name: 'Officer A' },
  { id: 'insp-extra', status: 'submitted', type: 'estate_walkabout', submitted_at: '2026-11-12T11:00:00Z', location_label: 'Oaklea extra visit', inspector_name: 'Officer B' },
  { id: 'insp-draft', status: 'draft', type: 'estate_walkabout', location_label: 'Draft only' },
]

const actions = [
  { id: 'a1', inspectionId: 'insp-1', questionId: 'ew_it_bulk_refuse_removal', title: 'Bulk refuse by the chute', category: 'estate_walkabout', status: 'completed', completedAt: '2026-10-18T09:00:00Z', createdAt: '2026-10-07T15:00:00Z' },
  { id: 'a2', inspectionId: 'insp-1', questionId: 'ew_it_grounds', title: 'Grass and hedges', category: 'estate_walkabout', status: 'completed', completedAt: '2027-01-08T09:00:00Z', createdAt: '2026-10-07T15:00:00Z' },
  { id: 'a3', inspectionId: 'insp-1', questionId: 'ew_it_parking', title: 'Parking bay markings', category: 'estate_walkabout', status: 'open', createdAt: '2026-10-07T15:00:00Z' },
  { id: 'a4', inspectionId: 'insp-1', questionId: 'ew_it_fire_doors_exits', title: 'Fire door closer', category: 'estate_walkabout', status: 'open', createdAt: '2026-10-07T15:00:00Z' },
  { id: 'a5', inspectionId: 'insp-extra', questionId: 'ew_it_bulk_refuse_removal', title: 'Fly-tipping at the bin store', category: 'estate_walkabout', status: 'open', createdAt: '2026-11-12T11:00:00Z' },
  { id: 'a6', inspectionId: 'insp-1', questionId: 'ew_it_grounds', title: 'Grass and hedges', category: 'estate_walkabout', status: 'open', supersededBy: 'a2', createdAt: '2026-10-08T09:00:00Z' },
  { id: 'a7', inspectionId: 'insp-1', questionId: 'ew_improve', title: 'Estate improvement opportunity by the hall', category: 'estate_walkabout', status: 'open', createdAt: '2026-10-07T15:00:00Z' },
  { id: 'a8', inspectionId: 'insp-2', questionId: 'ew_it_bulk_refuse_removal', title: 'Bulk refuse by the chute', category: 'estate_walkabout', status: 'open', createdAt: '2026-12-02T15:00:00Z' },
]

const report = buildPmgReport({
  visits,
  locations,
  matches,
  inspections,
  actions,
  financialYearStart: 2026,
  quarter: 3,
  today,
  commentary: 'Two historical walkabouts still need their completion records verified. The housing team will check those records before the January meeting.',
})

const outDir = process.argv[2] || '/opt/cursor/artifacts'
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(`${outDir}/walkabout-pmg-example.pdf`, await renderPmgPdf(report))
fs.writeFileSync(`${outDir}/walkabout-pmg-example.xlsx`, await renderPmgWorkbook(report))
fs.writeFileSync(`${outDir}/walkabout-pmg-example.json`, JSON.stringify({
  range: report.range,
  summary: report.summary,
  themes: report.themes,
  actions: report.actions,
  recurring: report.recurring,
  quarterComparison: report.quarterComparison.map((quarter) => ({
    label: quarter.label,
    scheduled: quarter.scheduled,
    completed: quarter.completed,
    completionPct: quarter.completionPct,
    overdue: quarter.overdue,
    cancelled: quarter.cancelled,
  })),
}, null, 2))

const max = report.themes[0]?.count || 1
const bars = report.themes.map((theme) => `
  <div class="bar"><span>${theme.theme}</span><i style="width:${Math.max(8, (theme.count / max) * 100)}%"></i><b>${theme.count}</b></div>`).join('')
const cards = [
  ['Scheduled', report.summary.scheduled],
  ['Completed', report.summary.completed],
  ['Visits due confirmed complete', report.headline.completionHeadline],
  ['Partially completed', report.summary.partiallyCompleted],
  ['Outstanding', report.summary.outstanding],
  ['Overdue', report.summary.overdue],
  ['Cancelled', report.summary.cancelled],
  ['Rescheduled', report.summary.rescheduled],
  ['Not yet due', report.summary.notYetDue],
].map(([label, value]) => `<article><small>${label}</small><strong>${value}</strong></article>`).join('')
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Walkabout performance preview</title>
<style>
  body { font-family: Georgia, sans-serif; margin: 32px auto; max-width: 920px; color: #1f2937; }
  h1 { font-family: Helvetica, Arial, sans-serif; font-size: 28px; margin-bottom: 0; }
  p { color: #4b5563; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  article { border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px; background: #fff; }
  small { display: block; color: #6b7280; }
  strong { font-size: 28px; }
  .bar { display: grid; grid-template-columns: 220px 1fr 32px; gap: 8px; align-items: center; margin: 6px 0; font-family: Helvetica, Arial, sans-serif; font-size: 14px; }
  .bar i { display: block; height: 12px; background: #1d4e89; border-radius: 99px; }
  table { width: 100%; border-collapse: collapse; font-family: Helvetica, Arial, sans-serif; }
  th, td { text-align: left; padding: 6px 4px; border-bottom: 1px solid #e5e7eb; }
  .note { font-size: 13px; }
</style></head><body>
<h1>Walkabout performance</h1>
<p>Example for 2026/27 Q3, prepared ${today}. Sample figures for review, not a live production extract.</p>
<div class="grid">${cards}</div>
<p>Locations due ${report.summary.locationsDue}, completed ${report.summary.locationsCompleted}. Blocks due ${report.summary.blocksDue}, completed ${report.summary.blocksCompleted}. Additional unscheduled walkabouts ${report.summary.unscheduledCompleted}. In-app ${report.summary.inAppCompletions}, outside the app ${report.summary.externalCompletions}. Matches awaiting review ${report.summary.uncertainMatches}.</p>
<h2>Themes</h2>
${bars}
<h2>Quarterly comparison</h2>
<table><tr><th>Quarter</th><th>Scheduled</th><th>Completed</th><th>Completion</th></tr>
${report.quarterComparison.map((quarter) => `<tr><td>${quarter.label}</td><td>${quarter.scheduled}</td><td>${quarter.completed}</td><td>${quarter.completionPct == null ? '—' : `${quarter.completionPct}%`}</td></tr>`).join('')}
</table>
<p class="note">${report.notes.join(' ')}</p>
</body></html>`
fs.writeFileSync(`${outDir}/walkabout-performance-preview.html`, html)
console.log(JSON.stringify({
  headline: report.headline.completionHeadline,
  analyticsCard: `${report.headline.completed} of ${report.headline.visitsDue} (${report.headline.dueCompletionPct}%)`,
  unverified: report.headline.unverified,
  commentary: report.commentary,
  summary: report.summary,
}, null, 2))
