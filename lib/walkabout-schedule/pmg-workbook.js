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
    { header: 'Value', key: 'value', width: 18 },
  ], [
    { measure: 'Period', value: report.range.label },
    { measure: 'Walkabouts scheduled', value: summary.scheduled },
    { measure: 'Walkabouts completed', value: summary.completed },
    { measure: 'Completion percentage', value: summary.completionPct },
    { measure: 'Partially completed', value: summary.partiallyCompleted },
    { measure: 'Outstanding', value: summary.outstanding },
    { measure: 'Overdue', value: summary.overdue },
    { measure: 'Cancelled', value: summary.cancelled },
    { measure: 'Rescheduled', value: summary.rescheduled },
    { measure: 'Not yet due', value: summary.notYetDue },
    { measure: 'Locations due', value: summary.locationsDue },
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
    { header: 'Overdue', key: 'overdue', width: 12 },
    { header: 'Cancelled', key: 'cancelled', width: 12 },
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
