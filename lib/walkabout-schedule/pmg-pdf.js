import fs from 'node:fs'
import path from 'node:path'
import PDFDocument from 'pdfkit'

const MAGENTA = '#8A1566'
const NAVY = '#1E3A8A'
const INK = '#111827'
const MUTED = '#4B5563'
const RULE = '#E5E7EB'
const GREEN = '#15803D'
const AMBER = '#B45309'
const RED = '#991B1B'
const LEFT = 48
const RIGHT = 547
const BOTTOM = 780
const CONTENT = RIGHT - LEFT

function fontFile(name) {
  return path.join(process.cwd(), 'lib', 'walkabout-schedule', 'fonts', name)
}

function logoFile() {
  return path.join(process.cwd(), 'public', 'croydon-housing-logo.png')
}

export function renderPmgPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 })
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
    let y = 40

    function newPage() {
      doc.addPage()
      y = 48
    }

    function ensure(height) {
      if (y + height > BOTTOM) newPage()
    }

    function text(value, x, size, font, color, width, extra = {}) {
      doc.font(font).fontSize(size).fillColor(color)
      doc.text(String(value), x, y, { width, lineBreak: false, ...extra })
    }

    function gap(amount) {
      y += amount
    }

    function heading(value) {
      ensure(26)
      text(value, LEFT, 14, strong, MAGENTA, CONTENT)
      gap(20)
    }

    function paragraph(value, size = 10, color = INK) {
      doc.font(body).fontSize(size).fillColor(color)
      const height = doc.heightOfString(String(value), { width: CONTENT })
      ensure(height + 8)
      doc.text(String(value), LEFT, y, { width: CONTENT })
      y += height + 8
    }

    const logo = logoFile()
    if (fs.existsSync(logo)) {
      doc.image(logo, LEFT, y, { height: 28 })
      y += 36
    }
    text('Estate walkabout performance', LEFT, 20, strong, MAGENTA, CONTENT)
    gap(24)
    text('PMG quarterly report', LEFT, 12, body, INK, CONTENT)
    gap(16)
    text(report.range.label, LEFT, 11, strong, NAVY, CONTENT)
    gap(16)
    text(`Reporting date ${report.reportingDateLabel}. Each scheduled walkabout is counted once.`, LEFT, 10, body, MUTED, CONTENT)
    gap(14)
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor(MAGENTA).lineWidth(2).stroke()
    gap(14)

    heading('Headline performance')
    const summary = report.summary
    const cards = [
      ['Scheduled', summary.scheduled, NAVY],
      ['Confirmed completed', summary.completed, GREEN],
      ['Confirmed completion', summary.completionPct == null ? '—' : `${summary.completionPct}%`, NAVY],
      ['Partially completed', summary.partiallyCompleted, NAVY],
      ['Unverified historical', summary.unverified, AMBER],
      ['Confirmed overdue', summary.overdue, RED],
      ['Not yet due', summary.notYetDue, NAVY],
      ['Cancelled', summary.cancelled, MUTED],
      ['Rescheduled', summary.rescheduled, NAVY],
    ]
    const cardW = (CONTENT - 16) / 3
    const cardH = 52
    ensure(cardH * 3 + 16)
    cards.forEach((card, index) => {
      const column = index % 3
      const row = Math.floor(index / 3)
      const x = LEFT + column * (cardW + 8)
      const top = y + row * (cardH + 8)
      doc.roundedRect(x, top, cardW, cardH, 6).fillAndStroke('#ffffff', RULE)
      doc.rect(x, top, 4, cardH).fill(card[2])
      doc.font(body).fontSize(8).fillColor(MUTED).text(card[0], x + 12, top + 8, { width: cardW - 20, lineBreak: false })
      doc.font(strong).fontSize(16).fillColor(INK).text(String(card[1]), x + 12, top + 24, { width: cardW - 20, lineBreak: false })
    })
    y += cardH * 3 + 24
    paragraph('Unverified historical walkabouts have no confirmed record. That does not mean they were missed. Confirmed overdue is used only when someone has recorded that the walkabout was not carried out.')
    paragraph(report.locationExplanation)

    heading('Comparison with other quarters')
    const quarters = report.quarterComparison || []
    const max = Math.max(1, ...quarters.map((quarter) => quarter.scheduled || 0))
    const chartH = 96
    const groupW = CONTENT / Math.max(1, quarters.length)
    ensure(chartH + 56)
    const base = y + chartH
    quarters.forEach((quarter, index) => {
      const x = LEFT + index * groupW
      const bars = [
        [quarter.scheduled, NAVY],
        [quarter.completed, GREEN],
        [quarter.unverified, AMBER],
      ]
      bars.forEach((bar, barIndex) => {
        const height = Math.max(0, Math.round((bar[0] / max) * (chartH - 8)))
        if (height > 0) doc.rect(x + 8 + barIndex * 16, base - height, 12, height).fill(bar[1])
      })
      doc.font(strong).fontSize(9).fillColor(INK).text(`Q${quarter.quarter}`, x, base + 6, { width: groupW, align: 'left' })
    })
    y = base + 22
    const legend = [['Scheduled', NAVY], ['Confirmed completed', GREEN], ['Unverified', AMBER]]
    legend.forEach((item, index) => {
      const x = LEFT + index * 160
      doc.rect(x, y, 10, 10).fill(item[1])
      doc.font(body).fontSize(9).fillColor(INK).text(item[0], x + 14, y, { lineBreak: false })
    })
    gap(22)
    ensure(18 + quarters.length * 16)
    const headers = ['Quarter', 'Scheduled', 'Completed', 'Unverified', 'Overdue', 'Not yet due']
    const cols = [LEFT, 150, 230, 320, 410, 480]
    headers.forEach((header, index) => {
      doc.font(strong).fontSize(8).fillColor(MUTED).text(header, cols[index], y, { lineBreak: false })
    })
    gap(14)
    for (const quarter of quarters) {
      ensure(16)
      const values = [
        quarter.label,
        quarter.scheduled,
        quarter.completed,
        quarter.unverified,
        quarter.overdue,
        quarter.notYetDue,
      ]
      values.forEach((value, index) => {
        doc.font(body).fontSize(9).fillColor(INK).text(String(value), cols[index], y, { lineBreak: false })
      })
      gap(14)
    }
    gap(8)

    heading('Key themes')
    const themes = report.themes || []
    if (!themes.length) {
      paragraph('No theme chart is shown for this reporting date. Themes are counted from confirmed walkabout actions, and this report has none. A missing record is not treated as a finding.')
    } else {
      const themeMax = Math.max(1, ...themes.map((theme) => theme.count))
      for (const theme of themes.slice(0, 10)) {
        ensure(18)
        doc.font(body).fontSize(9).fillColor(INK).text(theme.theme, LEFT, y, { width: 180, lineBreak: false })
        const width = Math.max(4, Math.round((theme.count / themeMax) * 250))
        doc.rect(240, y + 1, width, 9).fill(MAGENTA)
        doc.font(strong).fontSize(9).fillColor(INK).text(String(theme.count), 500, y, { lineBreak: false })
        gap(16)
      }
    }
    gap(6)

    ensure(170)
    heading('Action completion')
    const actions = report.actions || {}
    const actionRows = [
      ['Actions raised', actions.raised],
      ['Actions completed', actions.completed],
      ['Completed during the period', actions.completedDuringPeriod],
      ['Completed after the period', actions.completedAfterPeriod],
      ['Actions outstanding', actions.outstanding],
      ['Percentage completed', actions.completedPct == null ? '—' : `${actions.completedPct}%`],
    ]
    for (const [label, value] of actionRows) {
      ensure(16)
      doc.font(body).fontSize(10).fillColor(INK).text(label, LEFT, y, { width: 340, lineBreak: false })
      doc.font(strong).fontSize(10).fillColor(INK).text(String(value), 400, y, { width: 147, align: 'right', lineBreak: false })
      gap(16)
    }
    for (const theme of (actions.byTheme || []).slice(0, 8)) {
      ensure(16)
      doc.font(body).fontSize(10).fillColor(INK).text(theme.theme, LEFT, y, { width: 340, lineBreak: false })
      doc.font(strong).fontSize(10).fillColor(INK).text(`${theme.completed} of ${theme.raised} completed`, 400, y, { width: 147, align: 'right', lineBreak: false })
      gap(16)
    }

    heading('Recurring issues')
    const recurring = report.recurring || []
    if (!recurring.length) paragraph('No theme recurred at the same location in this period.', 10, MUTED)
    for (const issue of recurring.slice(0, 8)) {
      paragraph(`${issue.address} — ${issue.theme} (${issue.count})`)
    }

    const commentary = String(report.commentary || '').trim() || 'Add commentary in the dashboard before downloading this report.'
    doc.font(body).fontSize(11)
    const boxHeight = Math.max(88, doc.heightOfString(commentary, { width: CONTENT - 20 }) + 20)
    ensure(46 + boxHeight)
    heading('Management commentary')
    paragraph('This wording is edited in the dashboard before the PDF is created.', 9, MUTED)
    doc.roundedRect(LEFT, y, CONTENT, boxHeight, 6).strokeColor(MAGENTA).lineWidth(1).stroke()
    doc.font(body).fontSize(11).fillColor(INK).text(commentary, LEFT + 10, y + 10, { width: CONTENT - 20 })
    y += boxHeight + 14

    const notes = (report.notes || []).join(' ')
    doc.font(body).fontSize(8)
    const notesHeight = doc.heightOfString(notes, { width: CONTENT })
    ensure(notesHeight + 4)
    doc.fillColor(MUTED).text(notes, LEFT, y, { width: CONTENT })
    doc.end()
  })
}
