/**
 * Calendar date as YYYY-MM-DD.
 *
 * Postgres date values arrive as Date objects at UTC midnight. String(date)
 * starts with the weekday and month, so slice(0, 10) drops the year.
 * new Date("Fri May 29") then parses as 29 May 2001. Keep the real year.
 */
export function toDateOnly(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const year = value.getUTCFullYear()
    const month = String(value.getUTCMonth() + 1).padStart(2, '0')
    const day = String(value.getUTCDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }
  const text = String(value).trim()
  const match = text.match(/^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/)
  return match ? match[1] : null
}

export function formatDateOnlyEnGb(value) {
  const iso = toDateOnly(value)
  if (!iso) return ''
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
