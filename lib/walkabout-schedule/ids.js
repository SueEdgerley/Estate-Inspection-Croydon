import { createHash, randomUUID } from 'node:crypto'

export function newScheduleId(prefix) {
  return `${prefix}_${randomUUID()}`
}

export function stableKey(prefix, parts) {
  const payload = parts.map((part) => String(part ?? '').trim()).join('|')
  const hash = createHash('sha256').update(payload).digest('hex').slice(0, 24)
  return `${prefix}:${hash}`
}

export function normaliseWalkaboutCode(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').trim().toUpperCase()
}

export function nextWalkaboutCode(financialYearStart, usedCodes) {
  const prefix = `WB-${financialYearStart}-`
  let max = 0
  for (const code of usedCodes) {
    const text = String(code || '').toUpperCase()
    if (!text.startsWith(prefix)) continue
    const number = Number(text.slice(prefix.length))
    if (Number.isInteger(number)) max = Math.max(max, number)
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`
}
