import ExcelJS from 'exceljs'

function addSheet(workbook, name, columns, rows) {
  const sheet = workbook.addWorksheet(name)
  sheet.columns = columns
  for (const row of rows) sheet.addRow(row)
  sheet.getRow(1).font = { bold: true }
  return sheet
}

export async function renderPmgWorkbook(report) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Estate walkabout performance'
  const summary = report.summary
  addSheet(workbook, 'Summary', [
    { header: 'Measure', key: 'measure', width: 48 },
    { header: 'Value', key: 'value', width: 88 },
  ], [
    { measure: 'Period', value: report.range.label },
    { measure: 'Walkabouts scheduled', value: summary.scheduled },
    { measure: 'Visits due', value: report.headline?.visitsDue },
    { measure: 'Walkabouts completed', value: summary.completed },
    { measure: 'Visits due confirmed complete', value: report.headline?.completionHeadline },
    { measure: 'Completed divided by all scheduled visits, including those not yet due', value: summary.completionPct },
    { measure: 'Partially completed', value: summary.partiallyCompleted },
    { measure: 'Reporting date', value: report.today },
    { measure: 'Outstanding', value: summary.outstanding },
    { measure: 'Unverified historical', value: summary.unverified },
    { measure: 'Confirmed overdue', value: summary.overdue },
    { measure: 'Cancelled', value: summary.cancelled },
    { measure: 'Rescheduled', value: summary.rescheduled },
    { measure: 'Not yet due', value: summary.notYetDue },
    { measure: 'Locations scheduled', value: summary.locationsScheduled },
    { measure: 'Locations due', value: summary.locationsDue },
    { measure: 'Locations not yet due', value: summary.locationsNotYetDue },
    { measure: 'Location explanation', value: report.locationExplanation },
    { measure: 'Locations completed', value: summary.locationsCompleted },
    { measure: 'Blocks due', value: summary.blocksDue },
    { measure: 'Blocks completed', value: summary.blocksCompleted },
    { measure: 'Additional unscheduled walkabouts', value: summary.unscheduledCompleted },
    { measure: 'Confirmed in the app', value: summary.inAppCompletions },
    { measure: 'Recorded from outside the app', value: summary.externalCompletions },
    { measure: 'Matches awaiting review', value: summary.uncertainMatches },
    { measure: 'Actions raised', value: report.actions.raised },
    { measure: 'Actions completed during the period', value: report.actions.completedDuringPeriod },
    { measure: 'Actions completed after the period', value: report.actions.completedAfterPeriod },
    { measure: 'Actions outstanding', value: report.actions.outstanding },
  ])
  addSheet(workbook, 'Quarters', [
    { header: 'Quarter', key: 'label', width: 16 },
    { header: 'Scheduled', key: 'scheduled', width: 14 },
    { header: 'Completed', key: 'completed', width: 14 },
    { header: 'Completion percentage', key: 'completionPct', width: 24 },
    { header: 'Unverified historical', key: 'unverified', width: 22 },
    { header: 'Confirmed overdue', key: 'overdue', width: 20 },
    { header: 'Not yet due', key: 'notYetDue', width: 14 },
    { header: 'Cancelled', key: 'cancelled', width: 12 },
    { header: 'Locations scheduled', key: 'locationsScheduled', width: 20 },
    { header: 'Locations due', key: 'locationsDue', width: 16 },
    { header: 'Locations not yet due', key: 'locationsNotYetDue', width: 22 },
  ], report.quarterComparison || [])
  addSheet(workbook, 'Themes', [
    { header: 'Theme', key: 'theme', width: 36 },
    { header: 'Count', key: 'count', width: 12 },
  ], report.themes || [])
  addSheet(workbook, 'Walkabouts', [
    { header: 'Walkabout', key: 'walkaboutCode', width: 16 },
    { header: 'Original date', key: 'originalScheduledDate', width: 16 },
    { header: 'Current date', key: 'scheduledDate', width: 16 },
    { header: 'Performance', key: 'performance', width: 22 },
    { header: 'Housing officer', key: 'housingOfficerName', width: 22 },
    { header: 'Locations', key: 'locationCount', width: 12 },
    { header: 'Confirmed', key: 'confirmedCount', width: 12 },
  ], report.visits || [])
  const buffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(buffer)
}

function csvCell(value) {
  const text = value == null ? '' : String(value)
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export function renderPmgCsv(report) {
  const summary = report.summary
  const rows = [
    ['section', 'measure', 'value'],
    ['report', 'Period', report.range.label],
    ['report', 'Reporting date', report.today],
    ['schedule', 'Walkabouts scheduled', summary.scheduled],
    ['schedule', 'Visits due', report.headline?.visitsDue ?? ''],
    ['schedule', 'Walkabouts confirmed completed', summary.completed],
    ['schedule', 'Visits due confirmed complete', report.headline?.completionHeadline ?? ''],
    ['schedule', 'Completed divided by all scheduled visits, including those not yet due', summary.completionPct ?? ''],
    ['schedule', 'Partially completed', summary.partiallyCompleted],
    ['schedule', 'Unverified historical', summary.unverified],
    ['schedule', 'Confirmed overdue', summary.overdue],
    ['schedule', 'Outstanding', summary.outstanding],
    ['schedule', 'Cancelled', summary.cancelled],
    ['schedule', 'Rescheduled', summary.rescheduled],
    ['schedule', 'Not yet due', summary.notYetDue],
    ['schedule', 'Locations scheduled', summary.locationsScheduled],
    ['schedule', 'Locations due', summary.locationsDue],
    ['schedule', 'Locations not yet due', summary.locationsNotYetDue],
    ['schedule', 'Locations completed', summary.locationsCompleted],
    ['schedule', 'Blocks scheduled', summary.blocksScheduled],
    ['schedule', 'Blocks due', summary.blocksDue],
    ['schedule', 'Blocks not yet due', summary.blocksNotYetDue],
    ['schedule', 'Blocks completed', summary.blocksCompleted],
    ['schedule', 'Location explanation', report.locationExplanation],
    ['schedule', 'Additional unscheduled walkabouts', summary.unscheduledCompleted],
    ['schedule', 'Confirmed in the app', summary.inAppCompletions],
    ['schedule', 'Recorded from outside the app', summary.externalCompletions],
    ['schedule', 'Matches awaiting review', summary.uncertainMatches],
    ['actions', 'Raised', report.actions.raised],
    ['actions', 'Completed during the period', report.actions.completedDuringPeriod],
    ['actions', 'Completed after the period', report.actions.completedAfterPeriod],
    ['actions', 'Outstanding', report.actions.outstanding],
  ]
  for (const quarter of report.quarterComparison || []) {
    rows.push(['quarter', quarter.label, `scheduled ${quarter.scheduled}; completed ${quarter.completed}; unverified ${quarter.unverified}; overdue ${quarter.overdue}; not yet due ${quarter.notYetDue}; locations scheduled ${quarter.locationsScheduled}; locations due ${quarter.locationsDue}; locations not yet due ${quarter.locationsNotYetDue}`])
  }
  for (const theme of report.themes || []) rows.push(['theme', theme.theme, theme.count])
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`
}
