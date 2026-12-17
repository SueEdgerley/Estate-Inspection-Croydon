import { escapeCsvCell } from '@/lib/action-export-csv'
import { displayActionStatus } from '@/lib/action-display-formatter'
import { formatIssueReference } from '@/lib/issue-number'
import { groundsMaintenanceMatch } from '@/lib/grounds-maintenance-queue'
import { toDateOnly } from '@/lib/date-only'

const SOURCE_LABELS = {
  grounds_form: 'Grounds Maintenance form',
  estate_inspection: 'Estate inspection',
  esm: 'ESM report',
  other: 'Other',
}

function collapse(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function statusKey(status) {
  const raw = String(status || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (raw === 'inprogress' || raw === 'in_progress') return 'in_progress'
  if (raw === 'completed') return 'completed'
  if (raw === 'closed') return 'closed'
  if (raw === 'open') return 'open'
  return 'other'
}

function locationLabel(action) {
  return (
    collapse(action.estate_block_name) ||
    [collapse(action.estate_name), collapse(action.block_name)].filter(Boolean).join(' / ') ||
    collapse(action.location) ||
    collapse(action.inspection_location_label) ||
    'Not recorded'
  )
}

function latestUpdate(action) {
  const note = collapse(action.repair_notes)
  const when = action.repair_updated_at || action.updated_at || ''
  if (note && when) return `${note} (${when})`
  return note || (when ? String(when) : '')
}

export function buildGroundsMaintenanceReportCsv(actions = []) {
  const rows = Array.isArray(actions) ? actions : []
  const included = []
  const unconfident = []
  for (const action of rows) {
    const match = groundsMaintenanceMatch(action)
    if (match.include) included.push({ action, match })
    else if (match.confidence === 'unconfident') unconfident.push({ action, match })
  }

  const counts = { open: 0, in_progress: 0, completed: 0, closed: 0 }
  const byLocation = new Map()
  for (const { action } of included) {
    const key = statusKey(action.status)
    if (counts[key] != null) counts[key] += 1
    if (key === 'open' || key === 'in_progress') {
      const location = locationLabel(action)
      byLocation.set(location, (byLocation.get(location) || 0) + 1)
    }
  }
  const outstanding = counts.open + counts.in_progress

  const lines = [
    ['Grounds Maintenance report'],
    ['Open', counts.open],
    ['In Progress', counts.in_progress],
    ['Completed', counts.completed],
    ['Closed', counts.closed],
    ['Outstanding', outstanding],
    [],
    ['Outstanding by estate or block', 'Count'],
    ...[...byLocation.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([location, count]) => [location, count]),
    [],
    [
      'Issue reference',
      'Issue',
      'Source form',
      'Source inspection',
      'Date raised',
      'Status',
      'Latest update',
      'Priority',
      'Expected completion',
      'Estate or block',
      'Stored category',
    ],
    ...included.map(({ action, match }) => [
      formatIssueReference(action.issue_number),
      collapse(action.title),
      SOURCE_LABELS[match.source] || match.source,
      action.inspection_id ? `/inspections/${action.inspection_id}` : '',
      action.created_at ? String(action.created_at) : '',
      displayActionStatus(action.status),
      latestUpdate(action),
      collapse(action.priority),
      toDateOnly(action.expected_completion_date) || '',
      locationLabel(action),
      collapse(action.category),
    ]),
    [],
    ['Historic records not classified confidently', unconfident.length],
    ['These rows are listed for review and are not included in the counts above.'],
    ['Issue reference', 'Issue', 'Source form', 'Stored category', 'Status'],
    ...unconfident.map(({ action, match }) => [
      formatIssueReference(action.issue_number),
      collapse(action.title),
      SOURCE_LABELS[match.source] || match.source,
      collapse(action.category),
      displayActionStatus(action.status),
    ]),
  ]

  return `\uFEFF${lines.map((line) => line.map((cell) => escapeCsvCell(cell)).join(',')).join('\r\n')}\r\n`
}
