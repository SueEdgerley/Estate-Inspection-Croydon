import { normText } from './normalise.js'

const UNMATCHED_METHODS = new Set([
  'unmatched',
  'postcode_conflict',
  'ambiguous',
  'ambiguous_name',
  'unknown_block_id',
  'inactive_block',
])

export function describeSchedule(visits) {
  const meetingPointVariants = []
  const conflictingDates = []
  const unmatchedAddresses = []
  for (const visit of visits) {
    const points = (visit.meetingPointVariants || []).map((value) => String(value || '').trim()).filter(Boolean)
    if (new Set(points.map((value) => normText(value))).size > 1) {
      meetingPointVariants.push({
        walkaboutCode: visit.walkaboutCode || '',
        scheduledDate: visit.originalScheduledDate,
        officer: visit.housingOfficerName,
        meetingPoints: points,
        locations: (visit.locations || []).length,
      })
    }
    if ((visit.dateValues || []).length > 1) {
      conflictingDates.push({
        walkaboutCode: visit.walkaboutCode || '',
        officer: visit.housingOfficerName,
        dates: visit.dateValues,
      })
    }
    for (const location of visit.locations || []) {
      if (!UNMATCHED_METHODS.has(location.blockMatchMethod)) continue
      unmatchedAddresses.push({
        walkaboutCode: visit.walkaboutCode || '',
        address: location.address,
        postcode: location.postcode,
        method: location.blockMatchMethod,
        sourceBlockRef: location.sourceBlockRef || '',
      })
    }
  }

  const sameDay = new Map()
  for (const visit of visits) {
    const key = `${visit.originalScheduledDate}|${normText(visit.housingOfficerName)}`
    if (!sameDay.has(key)) sameDay.set(key, [])
    sameDay.get(key).push(visit)
  }
  const sameDaySeparateVisits = []
  for (const list of sameDay.values()) {
    const points = [...new Set(list.map((visit) => normText(visit.meetingPoint)).filter(Boolean))]
    if (list.length > 1 && points.length > 1) {
      sameDaySeparateVisits.push({
        date: list[0].originalScheduledDate,
        officer: list[0].housingOfficerName,
        visits: list.map((visit) => ({
          walkaboutCode: visit.walkaboutCode || '',
          meetingPoint: visit.meetingPoint,
          locations: (visit.locations || []).length,
        })),
      })
    }
  }

  return { meetingPointVariants, conflictingDates, sameDaySeparateVisits, unmatchedAddresses }
}
