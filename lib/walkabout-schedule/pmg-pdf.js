import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import { performanceHeadline } from './pmg-report.js'

const MAGENTA = '#8A1566'
const NAVY = '#1E3A8A'
const INK = '#111827'
const MUTED = '#4B5563'
const RULE = '#E5E7EB'
const PALE = '#FDF2F8'
const GREEN = '#15803D'
const AMBER = '#B45309'
const RED = '#991B1B'
const LEFT = 40
const RIGHT = 555
const CONTENT = RIGHT - LEFT
const BOTTOM = 792
const FOOTER_Y = 808

export const PMG_PDF_CONTENT_WIDTH = CONTENT

export const PMG_PDF_TABLES = {
  quarters: [78, 36, 34, 38, 34, 40, 46, 40, 40, 44, 38],
  recurring: [120, 155, 175, 49],
  estates: [150, 300, 49],
  verify: [78, 72, 110, 239],
}

function fontFile(name) {
  return path.join(process.cwd(), 'lib', 'walkabout-schedule', 'fonts', name)
}

function logoFile() {
  return path.join(process.cwd(), 'public', 'croydon-housing-logo.png')
}

function widthsFit(widths) {
  return widths.reduce((sum, width) => sum + width, 0) <= CONTENT
}

export function pmgPdfTablesFitPage() {
  return Object.values(PMG_PDF_TABLES).every(widthsFit)
}

export function renderPmgPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 32, bottom: 18, left: LEFT, right: 595.28 - RIGHT },
      bufferPages: true,
    })
    const regular = fontFile('Carlito-Regular.ttf')
    const bold = fontFile('Carlito-Bold.ttf')
    const body = fs.existsSync(regular) ? 'Carlito' : 'Helvetica'
    const strong = fs.existsSync(bold) ? 'Carlito-Bold' : 'Helvetica-Bold'
    if (body === 'Carlito') doc.registerFont('Carlito', regular)
    if (strong === 'Carlito-Bold') doc.registerFont('Carlito-Bold', bold)
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    let y = 34

    function newPage() {
      doc.addPage()
      y = 36
    }

    function ensure(height) {
      if (y + height > BOTTOM) newPage()
    }

    function measure(value, width, size, font) {
      doc.font(font).fontSize(size)
      return doc.heightOfString(String(value ?? ''), { width })
    }

    function write(value, x, width, { size = 10, font = body, color = INK, gap = 4, align = 'left' } = {}) {
      const height = measure(value, width, size, font)
      ensure(height)
      doc.font(font).fontSize(size).fillColor(color)
      doc.text(String(value ?? ''), x, y, { width, align })
      y = doc.y + gap
    }

    function heading(value) {
      ensure(22)
      write(value, LEFT, CONTENT, { size: 13, font: strong, color: MAGENTA, gap: 6 })
    }

    function drawCards(cards, columns) {
      const gapX = 6
      const cardW = (CONTENT - gapX * (columns - 1)) / columns
      const cardH = 42
      const rows = Math.ceil(cards.length / columns)
      ensure(rows * (cardH + 6))
      const top = y
      cards.forEach((card, index) => {
        const column = index % columns
        const row = Math.floor(index / columns)
        const x = LEFT + column * (cardW + gapX)
        const cardTop = top + row * (cardH + 6)
        doc.roundedRect(x, cardTop, cardW, cardH, 4).fillAndStroke('#ffffff', RULE)
        doc.rect(x, cardTop, 3, cardH).fill(card[2])
        doc.font(body).fontSize(7).fillColor(MUTED).text(card[0], x + 8, cardTop + 6, { width: cardW - 14, lineBreak: false })
        doc.font(strong).fontSize(13).fillColor(INK).text(String(card[1]), x + 8, cardTop + 20, { width: cardW - 14, lineBreak: false })
      })
      y = top + rows * (cardH + 6) + 2
    }

    function bars(items, color, labelWidth = 150) {
      const max = Math.max(1, ...items.map((item) => item.value || 0))
      for (const item of items) {
        ensure(16)
        doc.font(body).fontSize(8).fillColor(INK).text(item.label, LEFT, y, { width: labelWidth, lineBreak: false })
        const width = Math.max(item.value ? 3 : 0, Math.round((item.value / max) * 250))
        if (width) doc.rect(LEFT + labelWidth + 6, y + 1, width, 8).fill(color)
        doc.font(strong).fontSize(8).fillColor(INK).text(String(item.value), LEFT + labelWidth + 264, y, { width: 40, lineBreak: false })
        y += 14
      }
    }

    function table(columns, rows, { fontSize = 8 } = {}) {
      const widths = columns.map((column) => column.width)
      function header() {
        const labels = columns.map((column) => column.label)
        const height = Math.max(...labels.map((label, index) => measure(label, widths[index] - 4, fontSize, strong))) + 6
        ensure(height + 2)
        const top = y
        doc.rect(LEFT, top, CONTENT, height).fill(PALE)
        let x = LEFT
        labels.forEach((label, index) => {
          doc.font(strong).fontSize(fontSize).fillColor(MAGENTA).text(label, x + 2, top + 3, { width: widths[index] - 4 })
          x += widths[index]
        })
        y = top + height
      }
      header()
      for (const row of rows) {
        const values = columns.map((column) => row[column.key] ?? '')
        const height = Math.max(12, ...values.map((value, index) => measure(value, widths[index] - 4, fontSize, body))) + 5
        if (y + height > BOTTOM) {
          newPage()
          header()
        }
        const top = y
        doc.moveTo(LEFT, top + height).lineTo(RIGHT, top + height).strokeColor(RULE).lineWidth(0.4).stroke()
        let x = LEFT
        values.forEach((value, index) => {
          doc.font(body).fontSize(fontSize).fillColor(INK).text(String(value), x + 2, top + 2, { width: widths[index] - 4 })
          x += widths[index]
        })
        y = top + height
      }
      y += 8
    }

    const headline = report.headline || performanceHeadline(report.summary || {})
    const logo = logoFile()
    if (fs.existsSync(logo)) {
      doc.image(logo, LEFT, y, { height: 26 })
      y += 32
    }
    write('Estate walkabout performance', LEFT, CONTENT, { size: 18, font: strong, color: MAGENTA, gap: 2 })
    write('Quarterly report for the Performance Monitoring Group', LEFT, CONTENT, { size: 11, font: body, color: INK, gap: 6 })
    write(`Reporting period: ${report.range?.label || ''}`, LEFT, CONTENT, { size: 10, font: strong, color: NAVY, gap: 2 })
    write(`Date generated: ${report.reportingDateLabel || ''}`, LEFT, CONTENT, { size: 10, font: body, color: INK, gap: 2 })
    write(`Filters: ${report.filterLine || 'Housing officer: All'}`, LEFT, CONTENT, { size: 8, font: body, color: MUTED, gap: 6 })
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor(MAGENTA).lineWidth(2).stroke()
    y += 10

    heading('Visits')
    drawCards([
      ['Visits scheduled', headline.visitsScheduled, NAVY],
      ['Visits due', headline.visitsDue, NAVY],
      ['Completed', headline.completed, GREEN],
      ['Partially completed', headline.partiallyCompleted, NAVY],
      ['Outstanding', headline.outstanding, AMBER],
      ['Overdue', headline.overdue, RED],
      ['Unverified historical', headline.unverified, AMBER],
      ['Not yet due', headline.notYetDue, NAVY],
      ['Cancelled', headline.cancelled, MUTED],
      ['Rescheduled', headline.rescheduled, NAVY],
    ], 5)
    doc.font(strong).fontSize(12)
    const headlineHeight = Math.max(16, doc.heightOfString(headline.completionHeadline, { width: 360 }))
    ensure(headlineHeight)
    doc.fillColor(NAVY).text(headline.completionHeadline, LEFT, y, { width: 360 })
    doc.fillColor(AMBER).text(`${headline.unverified} unverified`, LEFT + 370, y, { width: CONTENT - 370, align: 'right' })
    y += headlineHeight + 4
    write(report.completionExplanation || '', LEFT, CONTENT, { size: 8, color: INK, gap: 6 })

    heading('Locations')
    drawCards([
      ['Locations scheduled', headline.locationsScheduled, NAVY],
      ['Locations due', headline.locationsDue, NAVY],
      ['Locations completed', headline.locationsCompleted, GREEN],
      ['Locations not yet due', headline.locationsNotYetDue, NAVY],
    ], 4)
    write(report.locationExplanation || '', LEFT, CONTENT, { size: 8, color: MUTED, gap: 6 })

    const unverified = headline.unverified
    const flag = unverified
      ? `${unverified} historical ${unverified === 1 ? 'visit has' : 'visits have'} no confirmed record. ${unverified === 1 ? 'It is' : 'They are'} not counted as completed or as confirmed overdue. A missing match is not evidence that the visit was missed.`
      : 'No historical visits are waiting for verification under these filters. A missing match is not treated as overdue.'
    const flagHeight = Math.max(28, measure(flag, CONTENT - 16, 8, strong) + 12)
    ensure(flagHeight)
    doc.roundedRect(LEFT, y, CONTENT, flagHeight, 4).fillAndStroke('#FFFBEB', '#F5D0A9')
    doc.font(strong).fontSize(8).fillColor(AMBER).text(flag, LEFT + 8, y + 6, { width: CONTENT - 16 })
    y += flagHeight + 8

    heading('Quarterly comparison')
    const quarters = report.quarterComparison || []
    const chartH = 88
    ensure(chartH + 36)
    const groupW = CONTENT / Math.max(1, quarters.length)
    const base = y + chartH
    const max = Math.max(1, ...quarters.map((quarter) => quarter.scheduled || 0))
    quarters.forEach((quarter, index) => {
      const x = LEFT + index * groupW
      ;[
        [quarter.scheduled, NAVY],
        [quarter.completed, GREEN],
        [quarter.unverified, AMBER],
      ].forEach((bar, barIndex) => {
        const height = Math.max(0, Math.round((bar[0] / max) * (chartH - 16)))
        const barX = x + 12 + barIndex * 18
        if (height) doc.rect(barX, base - height, 12, height).fill(bar[1])
        doc.font(strong).fontSize(9).fillColor(INK).text(String(bar[0]), barX - 4, base - height - 12, {
          width: 20,
          align: 'center',
          lineBreak: false,
        })
      })
      const selected = report.range?.quarter && quarter.quarter === report.range.quarter
      doc.font(selected ? strong : body).fontSize(11).fillColor(selected ? MAGENTA : INK)
        .text(`Q${quarter.quarter}`, x + 10, base + 6, { width: groupW - 12, lineBreak: false })
    })
    y = base + 24
    ;[['Scheduled', NAVY], ['Confirmed completed', GREEN], ['Unverified', AMBER]].forEach((item, index) => {
      const x = LEFT + index * 170
      doc.rect(x, y, 10, 10).fill(item[1])
      doc.font(body).fontSize(10).fillColor(INK).text(item[0], x + 14, y - 1, { lineBreak: false })
    })
    y += 18

    heading('Main issues')
    const themes = (report.themes || []).slice(0, 6)
    if (!themes.length) {
      write('No theme chart is shown. Themes are counted from confirmed walkabout actions, and this selection has none. A missing record is not treated as a finding.', LEFT, CONTENT, { size: 8, color: MUTED, gap: 4 })
    } else {
      bars(themes.map((theme) => ({ label: theme.theme, value: theme.count })), MAGENTA, 170)
    }

    newPage()
    heading('Detailed breakdown')
    write('These figures are the same totals as the Walkabout performance tab for this period and these filters. Visits are counted once. Locations on a visit are counted separately.', LEFT, CONTENT, { size: 8, color: MUTED, gap: 6 })

    heading('Quarter by quarter')
    table(
      [
        ['Quarter', 'label', 78],
        ['Sched.', 'scheduled', 36],
        ['Due', 'due', 34],
        ['Done', 'completed', 38],
        ['Part', 'partiallyCompleted', 34],
        ['Outst.', 'outstanding', 40],
        ['Overdue', 'overdue', 46],
        ['Unver.', 'unverified', 40],
        ['Cancel', 'cancelled', 40],
        ['Resch.', 'rescheduled', 44],
        ['Future', 'notYetDue', 38],
      ].map(([label, key, width]) => ({ label, key, width })),
      quarters.map((quarter) => ({
        label: quarter.label,
        scheduled: quarter.scheduled,
        due: quarter.scheduled - quarter.notYetDue,
        completed: quarter.completed,
        partiallyCompleted: quarter.partiallyCompleted,
        outstanding: quarter.outstanding,
        overdue: quarter.overdue,
        unverified: quarter.unverified,
        cancelled: quarter.cancelled,
        rescheduled: quarter.rescheduled,
        notYetDue: quarter.notYetDue,
      }))
    )
    write('Sched. is visits scheduled. Due is scheduled minus not yet due. Done is confirmed completed. Overdue is confirmed overdue only. Unver. is a historical visit with no confirmed record.', LEFT, CONTENT, { size: 7, color: MUTED, gap: 8 })

    heading('Actions')
    const actions = report.actions || {}
    const actionRows = [
      ['Actions raised', actions.raised ?? 0],
      ['Actions completed', actions.completed ?? 0],
      ['Actions outstanding', actions.outstanding ?? 0],
      ['Completed during the period', actions.completedDuringPeriod ?? 0],
      ['Completed after the period', actions.completedAfterPeriod ?? 0],
      ['Percentage completed', actions.completedPct == null ? '—' : `${actions.completedPct}%`],
    ]
    for (const [label, value] of actionRows) {
      ensure(14)
      doc.font(body).fontSize(9).fillColor(INK).text(label, LEFT, y, { width: 360, lineBreak: false })
      doc.font(strong).fontSize(9).fillColor(INK).text(String(value), LEFT + 360, y, { width: CONTENT - 360, align: 'right', lineBreak: false })
      y += 14
    }
    y += 4
    write('Main issues by theme', LEFT, CONTENT, { size: 10, font: strong, color: MAGENTA, gap: 4 })
    const byTheme = actions.byTheme || []
    if (!byTheme.length) write('No actions were raised on the confirmed walkabouts in this selection.', LEFT, CONTENT, { size: 8, color: MUTED })
    else bars(byTheme.slice(0, 8).map((theme) => ({ label: theme.theme, value: theme.raised })), NAVY, 190)

    heading('Recurring themes')
    const recurring = report.recurring || []
    if (!recurring.length) {
      write('No theme recurred at the same location in this period.', LEFT, CONTENT, { size: 9, color: MUTED })
    } else {
      table(
        [
          { label: 'Estate', key: 'estate', width: 120 },
          { label: 'Location', key: 'address', width: 155 },
          { label: 'Theme', key: 'theme', width: 175 },
          { label: 'Times', key: 'count', width: 49 },
        ],
        recurring.slice(0, 12).map((issue) => ({
          estate: issue.estateName || '',
          address: issue.address || '',
          theme: issue.theme || '',
          count: issue.count,
        }))
      )
    }

    heading('Estates needing attention')
    const estates = report.estatesNeedingAttention || []
    if (!estates.length) {
      write('No estate has a recurring theme under these filters.', LEFT, CONTENT, { size: 9, color: MUTED })
    } else {
      table(
        [
          { label: 'Estate', key: 'estate', width: 150 },
          { label: 'Recurring themes', key: 'themes', width: 300 },
          { label: 'Times', key: 'count', width: 49 },
        ],
        estates.slice(0, 8)
      )
    }

    heading('Records still to verify')
    const records = report.recordsToVerify || []
    write('These historical visits have no confirmed completion. They stay out of the completed and confirmed-overdue figures until a match is confirmed.', LEFT, CONTENT, { size: 8, color: MUTED, gap: 4 })
    if (!records.length) {
      write('None under these filters.', LEFT, CONTENT, { size: 9, color: MUTED })
    } else {
      table(
        [
          { label: 'Walkabout', key: 'walkaboutCode', width: 78 },
          { label: 'Original date', key: 'originalScheduledDate', width: 72 },
          { label: 'Housing officer', key: 'housingOfficerName', width: 110 },
          { label: 'Locations', key: 'addresses', width: 239 },
        ],
        records.slice(0, 15)
      )
      if (records.length > 15) write(`${records.length - 15} more are on the Walkabout performance tab.`, LEFT, CONTENT, { size: 8, color: MUTED })
    }

    heading('Management commentary')
    write('What affected delivery, and what is being done next.', LEFT, CONTENT, { size: 9, font: strong, color: INK, gap: 4 })
    const commentary = String(report.commentary || '').trim() || 'No commentary has been added in Analytics yet. Use this space for a short update before the report is circulated.'
    const boxHeight = Math.max(72, measure(commentary, CONTENT - 16, 10, body) + 16)
    ensure(boxHeight + 4)
    doc.roundedRect(LEFT, y, CONTENT, boxHeight, 4).strokeColor(MAGENTA).lineWidth(1).stroke()
    doc.font(body).fontSize(10).fillColor(INK).text(commentary, LEFT + 8, y + 8, { width: CONTENT - 16 })
    y += boxHeight + 10

    write((report.notes || []).join(' '), LEFT, CONTENT, { size: 7, color: MUTED, gap: 2 })

    const range = doc.bufferedPageRange()
    for (let index = range.start; index < range.start + range.count; index += 1) {
      doc.switchToPage(index)
      doc.font(body).fontSize(8).fillColor(MUTED)
      doc.text(
        `Croydon Housing  ·  ${report.range?.label || 'Walkabout performance'}  ·  Page ${index - range.start + 1} of ${range.count}`,
        LEFT,
        FOOTER_Y,
        { width: CONTENT, align: 'center', lineBreak: false }
      )
    }
    doc.end()
  })
}
