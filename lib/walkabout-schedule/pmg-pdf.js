import PDFDocument from 'pdfkit'

const INK = '#1f2937'
const MUTED = '#4b5563'
const RULE = '#d1d5db'
const BAR = '#1d4e89'
const LEFT = 48
const RIGHT = 547
const BOTTOM = 780

export function renderPmgPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    let y = 48

    function newPage() {
      doc.addPage()
      y = 48
    }

    function ensure(height) {
      if (y + height > BOTTOM) newPage()
    }

    function write(text, x, size, font, color, width) {
      doc.font(font).fontSize(size).fillColor(color)
      doc.text(String(text), x, y, { width, lineBreak: false })
    }

    function gap(amount) {
      y += amount
    }

    function heading(text) {
      ensure(28)
      write(text, LEFT, 13, 'Helvetica-Bold', INK, 480)
      gap(20)
    }

    function rule() {
      ensure(12)
      doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor(RULE).stroke()
      gap(12)
    }

    function figure(label, value) {
      ensure(16)
      write(label, LEFT, 10, 'Helvetica', INK, 340)
      write(value, 400, 10, 'Helvetica-Bold', INK, 147)
      gap(16)
    }

    write('Estate walkabout performance', LEFT, 18, 'Helvetica-Bold', BAR, 480)
    gap(24)
    write('PMG quarterly report', LEFT, 12, 'Helvetica', INK, 480)
    gap(16)
    write(report.range.label, LEFT, 10, 'Helvetica', MUTED, 480)
    gap(14)
    write(`Figures prepared ${report.today}. Each scheduled walkabout is counted once.`, LEFT, 10, 'Helvetica', MUTED, 480)
    gap(16)
    rule()

    heading('Quarterly performance')
    const summary = report.summary
    const rows = [
      ['Walkabouts scheduled', summary.scheduled],
      ['Walkabouts completed', summary.completed],
      ['Completion', summary.completionPct == null ? '—' : `${summary.completionPct}%`],
      ['Partially completed', summary.partiallyCompleted],
      ['Outstanding', summary.outstanding],
      ['Overdue', summary.overdue],
      ['Cancelled', summary.cancelled],
      ['Rescheduled', summary.rescheduled],
      ['Not yet due', summary.notYetDue],
      ['Locations due', summary.locationsDue],
      ['Locations completed', summary.locationsCompleted],
      ['Blocks due', summary.blocksDue],
      ['Blocks completed', summary.blocksCompleted],
      ['Additional unscheduled walkabouts', summary.unscheduledCompleted],
      ['Confirmed in the app', summary.inAppCompletions],
      ['Recorded from outside the app', summary.externalCompletions],
      ['Matches awaiting review', summary.uncertainMatches],
    ]
    for (const [label, value] of rows) figure(label, value)
    gap(8)

    heading('Comparison with other quarters')
    ensure(18)
    write('Quarter', LEFT, 9, 'Helvetica-Bold', MUTED, 160)
    write('Scheduled', 220, 9, 'Helvetica-Bold', MUTED, 70)
    write('Completed', 310, 9, 'Helvetica-Bold', MUTED, 70)
    write('Completion', 400, 9, 'Helvetica-Bold', MUTED, 80)
    gap(16)
    for (const quarter of report.quarterComparison || []) {
      ensure(16)
      write(quarter.label, LEFT, 10, 'Helvetica', INK, 160)
      write(quarter.scheduled, 220, 10, 'Helvetica', INK, 70)
      write(quarter.completed, 310, 10, 'Helvetica', INK, 70)
      write(quarter.completionPct == null ? '—' : `${quarter.completionPct}%`, 400, 10, 'Helvetica', INK, 80)
      gap(16)
    }
    gap(8)

    heading('Key themes')
    const themes = report.themes || []
    const max = Math.max(1, ...themes.map((theme) => theme.count))
    if (!themes.length) {
      ensure(16)
      write('No walkabout actions were mapped to a theme in this period.', LEFT, 10, 'Helvetica', MUTED, 480)
      gap(16)
    }
    for (const theme of themes.slice(0, 12)) {
      ensure(18)
      write(theme.theme, LEFT, 9, 'Helvetica', INK, 180)
      const width = Math.max(4, Math.round((theme.count / max) * 220))
      doc.rect(240, y + 1, width, 8).fill(BAR)
      write(theme.count, 480, 9, 'Helvetica', INK, 40)
      gap(16)
    }
    gap(8)

    heading('Action completion')
    const actions = report.actions
    figure('Actions raised', actions.raised)
    figure('Actions completed', actions.completed)
    figure('Completed during the period', actions.completedDuringPeriod)
    figure('Completed after the period', actions.completedAfterPeriod)
    figure('Actions outstanding', actions.outstanding)
    figure('Percentage completed', actions.completedPct == null ? '—' : `${actions.completedPct}%`)
    for (const theme of (actions.byTheme || []).slice(0, 8)) {
      figure(theme.theme, `${theme.completed} of ${theme.raised} completed`)
    }
    gap(8)

    heading('Recurring issues')
    const recurring = report.recurring || []
    if (!recurring.length) {
      ensure(16)
      write('No theme recurred at the same location in this period.', LEFT, 10, 'Helvetica', MUTED, 480)
      gap(16)
    }
    for (const issue of recurring.slice(0, 8)) {
      ensure(16)
      write(`${issue.address} — ${issue.theme} (${issue.count})`, LEFT, 10, 'Helvetica', INK, 480)
      gap(16)
    }
    gap(8)

    const commentary = String(report.commentary || '').trim() || 'Add commentary before this report is circulated.'
    doc.font('Helvetica').fontSize(10)
    const boxHeight = Math.max(72, doc.heightOfString(commentary, { width: 470 }) + 16)
    ensure(28 + boxHeight + 8)
    heading('Management commentary')
    doc.rect(LEFT, y, RIGHT - LEFT, boxHeight).strokeColor(RULE).stroke()
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(commentary, LEFT + 8, y + 8, { width: RIGHT - LEFT - 16 })
    y += boxHeight + 16

    const notes = report.notes.join(' ')
    doc.font('Helvetica').fontSize(8)
    const notesHeight = doc.heightOfString(notes, { width: RIGHT - LEFT })
    ensure(notesHeight + 4)
    doc.fillColor(MUTED).text(notes, LEFT, y, { width: RIGHT - LEFT })
    doc.end()
  })
}
