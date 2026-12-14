const JSON_COLUMNS = new Set(['meeting_point_variants', 'event_log', 'audit_log', 'summary'])

const DATE_COLUMNS = new Set([
  'completed_on',
  'reviewed_at',
  'recorded_at',
  'cancelled_at',
  'original_scheduled_date',
  'scheduled_date',
])

export function isJsonColumn(column) {
  return JSON_COLUMNS.has(column)
}

/**
 * Postgres rejects an empty string for a date column. Inspection matches have no
 * completed_on, and the loaded value is '', so a confirm update must store null.
 */
export function storedColumnValue(column, value) {
  if (DATE_COLUMNS.has(column) && (value === '' || value == null)) return null
  if (JSON_COLUMNS.has(column)) return JSON.stringify(value ?? [])
  return value
}
