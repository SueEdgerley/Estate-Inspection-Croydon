/**
 * Read-only dry run of a legacy walkabout workbook against a block list.
 * Does not connect to a database.
 *
 * node scripts/walkabout-schedule-dry-run.mjs <workbook.xlsx> <blocks.csv>
 */
import fs from 'node:fs'
import { parse } from 'csv-parse/sync'
import { financialPeriodOf } from '../lib/walkabout-schedule/financial-year.js'
import { assemblePreview } from '../lib/walkabout-schedule/preview.js'
import { readScheduleWorkbook } from '../lib/walkabout-schedule/workbook.js'

const workbookPath = process.argv[2]
const blocksPath = process.argv[3]
if (!workbookPath || !blocksPath) {
  console.error('Usage: node scripts/walkabout-schedule-dry-run.mjs <workbook.xlsx> <blocks.csv>')
  process.exit(1)
}

const csv = fs.readFileSync(blocksPath, 'utf8').replace(/^\uFEFF/, '')
const records = parse(csv, { columns: true, skip_empty_lines: true, relax_column_count: true })
const blocks = records.map((row) => {
  const nameKey = Object.keys(row).find((key) => key.replace(/^\uFEFF/, '').trim().toLowerCase().startsWith('name'))
  const postcodeKey = Object.keys(row).find((key) => key.trim().toLowerCase().startsWith('postcode'))
  return {
    id: '',
    name: String(row[nameKey] || '').trim(),
    postcode: String(row[postcodeKey] || '').trim(),
    active: true,
  }
}).filter((block) => block.name)
blocks.forEach((block, index) => {
  block.id = `csv_${index + 1}`
})

const grouped = await readScheduleWorkbook(fs.readFileSync(workbookPath), blocks)
let sequence = 0
const preview = assemblePreview({
  grouped,
  createId: (prefix) => `${prefix}_${++sequence}`,
})

const unmatched = preview.findings.unmatchedAddresses || []
const byPeriod = {}
let locationCount = 0
for (const visit of preview.plan.resolvedVisits) {
  locationCount += visit.locations.length
  const period = financialPeriodOf(visit.originalScheduledDate)
  const key = period?.label || 'undated'
  if (!byPeriod[key]) byPeriod[key] = { visits: 0, locations: 0 }
  byPeriod[key].visits += 1
  byPeriod[key].locations += visit.locations.length
}
const abbey = preview.plan.resolvedVisits.filter((visit) =>
  visit.locations.some((location) => String(location.address).toLowerCase().includes('abbey court'))
).map((visit) => ({
  date: visit.originalScheduledDate,
  officer: visit.housingOfficerName,
  meetingPoint: visit.meetingPoint,
  locations: visit.locations.length,
}))
const summary = {
  kind: preview.kind,
  locationCount,
  byPeriod,
  abbey,
  counts: preview.counts,
  duplicates: (preview.findings.duplicates || []).length,
  missingMeetingPoint: (preview.findings.missingMeetingPoint || []).length,
  unparsedDates: preview.findings.unparsedDates || 0,
  meetingPointVariantVisits: (preview.findings.meetingPointVariants || []).length,
  sameDaySeparateVisits: (preview.findings.sameDaySeparateVisits || []).length,
  conflictingDates: (preview.findings.conflictingDates || []).length,
  unmatched: unmatched.length,
  unmatchedMethods: unmatched.reduce((counts, item) => {
    counts[item.method] = (counts[item.method] || 0) + 1
    return counts
  }, {}),
  unmatchedSample: unmatched.slice(0, 12),
  variantSample: (preview.findings.meetingPointVariants || []).slice(0, 8),
  sameDaySample: (preview.findings.sameDaySeparateVisits || []).slice(0, 6),
}
console.log(JSON.stringify(summary, null, 2))
