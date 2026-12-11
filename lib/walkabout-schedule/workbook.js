import ExcelJS from 'exceljs'
import { STANDARD_HEADERS } from './constants.js'
import { groupLegacyOccurrences, groupStandardRecords } from './group-schedule.js'
import { normaliseWalkaboutCode } from './ids.js'
import { headerKey, normTime, parseLooseDate } from './normalise.js'

export function excelCellValue(value) {
  if (value == null) return null
  if (value instanceof Date) return value
  if (typeof value === 'object') {
    if (Object.prototype.hasOwnProperty.call(value, 'result') && value.result != null) return excelCellValue(value.result)
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || '').join('')
    if (typeof value.text === 'string') return value.text
  }
  return value
}

function headerIndex(headers) {
  const index = new Map()
  headers.forEach((header, column) => {
    if (header && !index.has(header)) index.set(header, column)
  })
  return index
}

function readMatrix(sheet) {
  const headerRow = sheet.getRow(1)
  const headers = []
  headerRow.eachCell({ includeEmpty: false }, (cell, column) => {
    headers[column] = headerKey(excelCellValue(cell.value))
  })
  const rows = []
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return
    const values = []
    row.eachCell({ includeEmpty: false }, (cell, column) => {
      values[column] = excelCellValue(cell.value)
    })
    rows.push({ rowNumber, values })
  })
  return { headers, rows, columns: headerIndex(headers) }
}

function cell(row, columns, names) {
  for (const name of names) {
    const column = columns.get(name)
    if (column) return row.values[column]
  }
  return null
}

function text(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').trim()
}

export function readLegacyOccurrences(sheet) {
  const { rows, columns } = readMatrix(sheet)
  const occurrences = []
  for (const row of rows) {
    const address = text(cell(row, columns, ['address']))
    const postcode = text(cell(row, columns, ['postcode']))
    const shared = {
      rowNumber: row.rowNumber,
      address,
      postcode,
      estateName: text(cell(row, columns, ['estate'])),
      officer: text(cell(row, columns, ['housing officer'])),
      tom: text(cell(row, columns, ['tenancy operational manager'])),
      etm: text(cell(row, columns, ['estate team manager'])),
      rio: text(cell(row, columns, ['rio'])),
      startTime: normTime(cell(row, columns, ['estate walkabout start time'])),
      meetingRaw: text(cell(row, columns, ['estate walkabouts meeting point'])),
      meetingAlt: text(cell(row, columns, ['estate walkabout meeting point'])),
    }
    for (const slot of [1, 2, 3]) {
      const rawDate = cell(row, columns, [`estate walkabout ${slot}`])
      if (rawDate == null || text(rawDate) === '') continue
      const date = parseLooseDate(rawDate)
      const idNames = [`walkabout id ${slot}`]
      if (slot === 1) idNames.push('walkabout id')
      occurrences.push({
        ...shared,
        slot,
        date,
        unparsedDate: !date,
        walkaboutCode: normaliseWalkaboutCode(cell(row, columns, idNames)),
        sourceBlockRef: '',
      })
    }
  }
  return occurrences
}

export function readStandardRecords(sheet) {
  const { rows, columns } = readMatrix(sheet)
  return rows.map((row) => ({
    rowNumber: row.rowNumber,
    walkaboutId: normaliseWalkaboutCode(cell(row, columns, ['walkabout id'])),
    blockId: text(cell(row, columns, ['block id'])),
    address: text(cell(row, columns, ['address'])),
    postcode: text(cell(row, columns, ['postcode'])),
    estate: text(cell(row, columns, ['estate'])),
    date: parseLooseDate(cell(row, columns, ['scheduled date'])),
    startTime: normTime(cell(row, columns, ['start time'])),
    meetingPoint: text(cell(row, columns, ['meeting point'])),
    officer: text(cell(row, columns, ['housing officer'])),
    tom: text(cell(row, columns, ['tenancy operational manager'])),
    etm: text(cell(row, columns, ['estate team manager'])),
    rio: text(cell(row, columns, ['rio'])),
  }))
}

export async function readScheduleWorkbook(buffer, blocks = []) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const schedule = workbook.getWorksheet('Schedule')
  if (schedule) return groupStandardRecords(readStandardRecords(schedule), blocks)
  const sheet = workbook.getWorksheet('Housing Officer List') || workbook.worksheets[0]
  if (!sheet) {
    const error = new Error('The workbook has no schedule sheet.')
    error.code = 'DATE_REQUIRED'
    throw error
  }
  return groupLegacyOccurrences(readLegacyOccurrences(sheet), blocks)
}

export async function buildStandardTemplateBuffer({ blocks = [], staff = [], financialYearStart }) {
  const year = Number(financialYearStart)
  const workbook = new ExcelJS.Workbook()
  const instructions = workbook.addWorksheet('Instructions')
  instructions.addRow(['Estate walkabout schedule'])
  instructions.addRow([`Use this template from ${year}/${String(year + 1).slice(-2)} onwards.`])
  instructions.addRow(['Give every block on the same visit the same Walkabout ID. That ID is the link between locations.'])
  instructions.addRow(['Meeting point is published for residents. It does not decide which blocks belong to the visit.'])
  instructions.addRow(['Block IDs are filled from the current block list. Leave Walkabout ID blank on rows you are not scheduling.'])
  instructions.addRow(['Vacant is a valid housing officer where a patch has no named officer.'])
  instructions.getColumn(1).width = 130

  const schedule = workbook.addWorksheet('Schedule')
  schedule.addRow(STANDARD_HEADERS)
  schedule.getRow(1).font = { bold: true }
  for (const block of blocks.filter((item) => item.active !== false)) {
    schedule.addRow([
      '',
      block.id,
      block.name || '',
      block.postcode || '',
      block.estateName || block.estate_name || '',
    ])
  }
  schedule.columns.forEach((column) => {
    column.width = 28
  })

  const catalogue = workbook.addWorksheet('Blocks')
  catalogue.addRow(['Block ID', 'Address', 'Postcode', 'Estate', 'Active'])
  for (const block of blocks) {
    catalogue.addRow([
      block.id,
      block.name || '',
      block.postcode || '',
      block.estateName || block.estate_name || '',
      block.active !== false,
    ])
  }

  const people = workbook.addWorksheet('Staff')
  people.addRow(['Name', 'Job title', 'Email'])
  for (const person of staff) {
    people.addRow([person.name || '', person.jobTitle || person.job_title || '', person.email || ''])
  }

  return Buffer.from(await workbook.xlsx.writeBuffer())
}
