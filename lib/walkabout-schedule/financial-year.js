/**
 * Council financial year: April to March.
 * Q1 April–June, Q2 July–September, Q3 October–December, Q4 January–March.
 * Kept separate from the calendar quarters used by inspection analytics.
 */

export function financialPeriodOf(isoDate) {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const financialYearStart = month >= 4 ? year : year - 1
  const quarter = month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4
  return {
    financialYearStart,
    quarter,
    label: `${financialYearStart}/${String(financialYearStart + 1).slice(-2)} Q${quarter}`,
  }
}

export function financialQuarterRange(financialYearStart, quarter) {
  const year = Number(financialYearStart)
  const quarterNumber = Number(quarter)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
  const ranges = {
    1: [`${year}-04-01`, `${year}-06-30`],
    2: [`${year}-07-01`, `${year}-09-30`],
    3: [`${year}-10-01`, `${year}-12-31`],
    4: [`${year + 1}-01-01`, `${year + 1}-03-31`],
  }
  const pair = ranges[quarterNumber]
  if (!pair) return null
  return {
    dateFrom: pair[0],
    dateTo: pair[1],
    financialYearStart: year,
    quarter: quarterNumber,
    label: `${year}/${String(year + 1).slice(-2)} Q${quarterNumber}`,
  }
}

export function financialYearRange(financialYearStart) {
  const year = Number(financialYearStart)
  if (!Number.isInteger(year)) return null
  return { dateFrom: `${year}-04-01`, dateTo: `${year + 1}-03-31`, financialYearStart: year }
}

export function londonToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
}

export function daysBetween(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T00:00:00Z`)
  const to = Date.parse(`${toIso}T00:00:00Z`)
  if (Number.isNaN(from) || Number.isNaN(to)) return null
  return Math.round((to - from) / 86400000)
}
