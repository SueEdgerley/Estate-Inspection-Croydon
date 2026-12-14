export function normText(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[–—]/g, '-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normPostcode(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .trim()
}

export function normTime(value) {
  const compact = String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\./g, ':')
  if (!compact) return ''
  const match = compact.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)$/)
  if (!match) return normText(value)
  let hour = Number(match[1])
  const minute = Number(match[2] || 0)
  if (match[3] === 'pm' && hour < 12) hour += 12
  if (match[3] === 'am' && hour === 12) hour = 0
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function parseLooseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10)
  }
  if (value == null) return ''
  const text = String(value).replace(/\u00a0/g, ' ').trim()
  if (!text) return ''
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const uk = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{2,4})$/)
  if (!uk) return ''
  const day = uk[1].padStart(2, '0')
  const month = uk[2].padStart(2, '0')
  let year = uk[3]
  if (year.length === 2) year = Number(year) > 50 ? `19${year}` : `20${year}`
  return `${year}-${month}-${day}`
}

export function formatUkDate(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ''
  return `${match[3]}/${match[2]}/${match[1]}`
}

export function headerKey(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function mostCommon(values) {
  const counts = new Map()
  for (const value of values) {
    const key = String(value ?? '').trim()
    if (!key) continue
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let best = ''
  let bestCount = 0
  for (const [key, count] of counts) {
    if (count > bestCount || (count === bestCount && (best === '' || key.length < best.length))) {
      best = key
      bestCount = count
    }
  }
  return best
}
