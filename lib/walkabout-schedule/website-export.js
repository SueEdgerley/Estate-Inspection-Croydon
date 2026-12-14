import { WEBSITE_COLUMNS } from './constants.js'
import { formatUkDate, normPostcode, normText } from './normalise.js'
import { visitsInFinancialYear } from './performance.js'

export function formatStartTime(value) {
  const match = String(value || '').match(/^(\d{2}):(\d{2})$/)
  if (!match) return String(value || '')
  let hour = Number(match[1])
  const minute = match[2]
  const suffix = hour >= 12 ? 'pm' : 'am'
  if (hour === 0) hour = 12
  else if (hour > 12) hour -= 12
  return minute === '00' ? `${hour}${suffix}` : `${hour}:${minute}${suffix}`
}

export function buildWebsiteExportRows({ visits, locations, financialYearStart }) {
  const included = visitsInFinancialYear(visits, financialYearStart)
  const includedIds = new Set(included.map((visit) => visit.id))
  const byPlace = new Map()
  for (const location of locations) {
    if (location.active === false || !includedIds.has(location.visitId)) continue
    const visit = included.find((item) => item.id === location.visitId)
    const key = location.blockId || `${normText(location.address)}|${normPostcode(location.postcode)}`
    if (!byPlace.has(key)) byPlace.set(key, { location, visits: [] })
    const bucket = byPlace.get(key)
    if (!bucket.visits.some((item) => item.id === visit.id)) bucket.visits.push(visit)
  }

  let maxDates = 3
  for (const bucket of byPlace.values()) {
    bucket.visits.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.walkaboutCode.localeCompare(b.walkaboutCode))
    maxDates = Math.max(maxDates, bucket.visits.length)
  }

  const headers = [
    ...WEBSITE_COLUMNS,
    'Walkabout ID 1',
    'Walkabout ID 2',
    'Walkabout ID 3',
  ]
  for (let index = 4; index <= maxDates; index += 1) {
    headers.push(`Estate walkabout ${index}`, `Walkabout ID ${index}`)
  }
  headers.push('Schedule notes')

  const rows = [...byPlace.values()]
    .sort((a, b) => String(a.location.address).localeCompare(String(b.location.address)))
    .map((bucket) => {
      const ordered = bucket.visits
      const first = ordered[0]
      const notes = []
      if (ordered.some((visit) => visit.originalScheduledDate !== visit.scheduledDate)) {
        notes.push('A date was rearranged. The original date stays in the schedule module.')
      }
      const officers = new Set(ordered.map((visit) => normText(visit.housingOfficerName)).filter(Boolean))
      if (officers.size > 1) notes.push('Later visits have a different housing officer.')
      const row = {
        ADDRESS: bucket.location.address,
        POSTCODE: bucket.location.postcode || '',
        Estate: bucket.location.estateName || '',
        'Housing Officer': first.housingOfficerName || '',
        'TENANCY OPERATIONAL  MANAGER': first.tenancyOperationalManager || '',
        'Estate walkabout 1': formatUkDate(ordered[0]?.scheduledDate),
        'Estate walkabout 2': formatUkDate(ordered[1]?.scheduledDate),
        'Estate walkabout 3': formatUkDate(ordered[2]?.scheduledDate),
        'Estate walkabout start time': formatStartTime(first.startTime),
        'Estate walkabouts meeting point': first.meetingPoint || '',
        'Estate Walkabout Meeting Point': first.meetingPoint || '',
        'Estate Team Manager': first.estateTeamManager || '',
        RIO: first.rioName || '',
        'Walkabout ID 1': ordered[0]?.walkaboutCode || '',
        'Walkabout ID 2': ordered[1]?.walkaboutCode || '',
        'Walkabout ID 3': ordered[2]?.walkaboutCode || '',
        'Schedule notes': notes.join(' '),
      }
      for (let index = 4; index <= maxDates; index += 1) {
        row[`Estate walkabout ${index}`] = formatUkDate(ordered[index - 1]?.scheduledDate)
        row[`Walkabout ID ${index}`] = ordered[index - 1]?.walkaboutCode || ''
      }
      return row
    })

  return { headers, rows }
}

export async function buildWebsiteExportBuffer(args) {
  const { headers, rows } = buildWebsiteExportRows(args)
  const ExcelJS = (await import('exceljs')).default
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Housing Officer List')
  sheet.addRow(headers)
  sheet.getRow(1).font = { bold: true }
  for (const row of rows) sheet.addRow(headers.map((header) => row[header] || ''))
  sheet.columns.forEach((column) => {
    column.width = 28
  })
  return Buffer.from(await workbook.xlsx.writeBuffer())
}
