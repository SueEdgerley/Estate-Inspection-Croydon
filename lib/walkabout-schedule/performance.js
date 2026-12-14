import { financialQuarterRange, financialYearRange } from './financial-year.js'
import { matchCountsAsComplete } from './match-inspections.js'

export function visitPerformance(visit, locations, matches, today) {
  if (visit.status === 'cancelled') return 'cancelled'
  const active = locations.filter((location) => location.visitId === visit.id && location.active !== false)
  if (!active.length) {
    if (visit.scheduledDate > today) return 'not_yet_due'
    if (visit.scheduledDate < today) return 'overdue'
    return 'due_today'
  }
  const done = active.filter((location) => matches.some((match) => match.locationId === location.id && matchCountsAsComplete(match))).length
  if (done === active.length) return 'completed'
  if (done > 0) return 'partially_completed'
  if (visit.scheduledDate > today) return 'not_yet_due'
  if (visit.scheduledDate < today) return 'overdue'
  return 'due_today'
}

function summarise(visit, performance, locations, matches) {
  const active = locations.filter((location) => location.visitId === visit.id && location.active !== false)
  const confirmed = active.filter((location) => matches.some((match) => match.locationId === location.id && matchCountsAsComplete(match))).length
  return {
    id: visit.id,
    walkaboutCode: visit.walkaboutCode,
    originalScheduledDate: visit.originalScheduledDate,
    scheduledDate: visit.scheduledDate,
    dateMoved: visit.originalScheduledDate !== visit.scheduledDate,
    status: visit.status,
    performance,
    housingOfficerName: visit.housingOfficerName,
    meetingPoint: visit.meetingPoint,
    locationCount: active.length,
    confirmedCount: confirmed,
  }
}

export function buildQuarterReport({ visits, locations, matches, financialYearStart, quarter, today }) {
  const range = financialQuarterRange(financialYearStart, quarter)
  if (!range) {
    const error = new Error('Choose a financial year and a quarter from 1 to 4.')
    error.code = 'DATE_REQUIRED'
    throw error
  }
  const inRange = (iso) => Boolean(iso) && iso >= range.dateFrom && iso <= range.dateTo
  const operational = []
  const rescheduled = []
  const cancelled = []
  for (const visit of visits) {
    const performance = visitPerformance(visit, locations, matches, today)
    const currentIn = inRange(visit.scheduledDate)
    const originalIn = inRange(visit.originalScheduledDate)
    if (visit.status === 'cancelled' && (currentIn || originalIn)) {
      cancelled.push(summarise(visit, 'cancelled', locations, matches))
      continue
    }
    if (currentIn) operational.push(summarise(visit, performance, locations, matches))
    else if (originalIn && visit.scheduledDate !== visit.originalScheduledDate) {
      rescheduled.push(summarise(visit, 'rescheduled', locations, matches))
    }
  }
  const count = (performance) => operational.filter((visit) => visit.performance === performance).length
  return {
    range,
    today,
    scheduled: operational.length,
    completed: count('completed'),
    partiallyCompleted: count('partially_completed'),
    notYetDue: count('not_yet_due'),
    dueToday: count('due_today'),
    overdue: count('overdue'),
    cancelled: cancelled.length,
    rescheduled: rescheduled.length,
    visits: operational,
    rescheduledVisits: rescheduled,
    cancelledVisits: cancelled,
  }
}

export function visitsInFinancialYear(visits, financialYearStart) {
  const range = financialYearRange(financialYearStart)
  if (!range) return []
  return visits.filter((visit) => (
    visit.status !== 'cancelled'
    && visit.scheduledDate >= range.dateFrom
    && visit.scheduledDate <= range.dateTo
  ))
}
