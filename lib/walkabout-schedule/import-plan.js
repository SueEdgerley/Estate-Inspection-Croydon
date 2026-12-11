import { financialPeriodOf } from './financial-year.js'
import { nextWalkaboutCode, normaliseWalkaboutCode } from './ids.js'
import { normPostcode, normText } from './normalise.js'

export function visitWasRearranged(visit) {
  if (!visit) return false
  if (visit.originalScheduledDate && visit.scheduledDate && visit.originalScheduledDate !== visit.scheduledDate) return true
  return (visit.eventLog || []).some((event) => event && event.action === 'rescheduled')
}

function sameLocation(existing, incoming) {
  if (existing.sourceKey && existing.sourceKey === incoming.sourceKey) return true
  if (existing.blockId && incoming.blockId && existing.blockId === incoming.blockId) return true
  if (
    normText(existing.address) &&
    normText(existing.address) === normText(incoming.address) &&
    normPostcode(existing.postcode) === normPostcode(incoming.postcode)
  ) {
    return true
  }
  return false
}

function descriptiveChanges(existing, incoming) {
  const changes = {}
  const fields = [
    'startTime',
    'meetingPoint',
    'meetingPointVariants',
    'housingOfficerName',
    'tenancyOperationalManager',
    'estateTeamManager',
    'rioName',
  ]
  for (const field of fields) {
    const next = incoming[field]
    if (next == null || next === '') continue
    const current = existing[field]
    if (JSON.stringify(current ?? '') !== JSON.stringify(next)) changes[field] = next
  }
  return changes
}

export function planScheduleImport({
  incomingVisits,
  existingVisits = [],
  existingLocations = [],
  createId,
}) {
  const visitsById = new Map(existingVisits.map((visit) => [visit.id, { ...visit }]))
  const visitsByCode = new Map(existingVisits.map((visit) => [normaliseWalkaboutCode(visit.walkaboutCode), visit]))
  const visitsBySource = new Map(existingVisits.map((visit) => [visit.sourceKey, visit]))
  const locations = existingLocations.map((location) => ({ ...location }))
  const usedCodes = new Set(existingVisits.map((visit) => normaliseWalkaboutCode(visit.walkaboutCode)).filter(Boolean))
  const createVisits = []
  const updateVisits = []
  const createLocations = []
  const updateLocations = []
  const warnings = []
  const resolvedVisits = []
  const seenIncomingLocations = new Set()

  const ordered = [...incomingVisits].sort((a, b) => (
    String(a.originalScheduledDate).localeCompare(String(b.originalScheduledDate))
    || String(a.housingOfficerName).localeCompare(String(b.housingOfficerName))
    || String(a.meetingPoint).localeCompare(String(b.meetingPoint))
    || String(a.sourceKey).localeCompare(String(b.sourceKey))
  ))

  for (const incoming of ordered) {
    const uniqueLocations = []
    for (const location of incoming.locations || []) {
      if (seenIncomingLocations.has(location.sourceKey)) continue
      seenIncomingLocations.add(location.sourceKey)
      uniqueLocations.push(location)
    }
    if (!uniqueLocations.length) continue

    let existing = null
    const suppliedCode = normaliseWalkaboutCode(incoming.walkaboutCode)
    if (suppliedCode && visitsByCode.has(suppliedCode)) existing = visitsByCode.get(suppliedCode)
    if (!existing && incoming.sourceKey && visitsBySource.has(incoming.sourceKey)) existing = visitsBySource.get(incoming.sourceKey)
    if (!existing) {
      const visitIds = new Set()
      for (const location of uniqueLocations) {
        const prior = locations.find((item) => item.sourceKey === location.sourceKey)
        if (prior) visitIds.add(prior.visitId)
      }
      if (visitIds.size === 1) existing = visitsById.get([...visitIds][0])
      else if (visitIds.size > 1) {
        warnings.push({ type: 'location_visit_conflict', sourceKey: incoming.sourceKey, visitIds: [...visitIds] })
        existing = visitsById.get([...visitIds][0])
      }
    }

    let visitId
    let walkaboutCode
    if (!existing) {
      const year = financialPeriodOf(incoming.originalScheduledDate)?.financialYearStart || new Date().getFullYear()
      walkaboutCode = suppliedCode || nextWalkaboutCode(year, usedCodes)
      if (usedCodes.has(walkaboutCode) && visitsByCode.has(walkaboutCode)) {
        existing = visitsByCode.get(walkaboutCode)
      } else {
        usedCodes.add(walkaboutCode)
        visitId = createId('wsv')
        const created = {
          id: visitId,
          walkaboutCode,
          sourceType: incoming.sourceType,
          sourceKey: incoming.sourceKey,
          legacyGroupKey: incoming.legacyGroupKey || null,
          originalScheduledDate: incoming.originalScheduledDate,
          scheduledDate: incoming.originalScheduledDate,
          startTime: incoming.startTime || '',
          meetingPoint: incoming.meetingPoint || '',
          meetingPointVariants: incoming.meetingPointVariants || [],
          housingOfficerName: incoming.housingOfficerName || '',
          tenancyOperationalManager: incoming.tenancyOperationalManager || '',
          estateTeamManager: incoming.estateTeamManager || '',
          rioName: incoming.rioName || '',
          status: 'scheduled',
          eventLog: [],
        }
        createVisits.push(created)
        visitsById.set(visitId, created)
        visitsByCode.set(walkaboutCode, created)
        visitsBySource.set(created.sourceKey, created)
        existing = null
      }
    }

    if (existing) {
      visitId = existing.id
      walkaboutCode = existing.walkaboutCode
      const rearranged = visitWasRearranged(existing)
      const changes = descriptiveChanges(existing, incoming)
      if (existing.status === 'cancelled') {
        warnings.push({
          type: 'kept_cancelled_visit',
          walkaboutCode,
          originalScheduledDate: existing.originalScheduledDate,
        })
      } else if (!rearranged && existing.originalScheduledDate !== incoming.originalScheduledDate) {
        changes.originalScheduledDate = incoming.originalScheduledDate
        changes.scheduledDate = incoming.originalScheduledDate
      } else if (rearranged && existing.scheduledDate !== incoming.originalScheduledDate) {
        warnings.push({
          type: 'kept_rearranged_date',
          walkaboutCode,
          originalScheduledDate: existing.originalScheduledDate,
          scheduledDate: existing.scheduledDate,
          spreadsheetDate: incoming.originalScheduledDate,
        })
      }
      if (incoming.sourceKey && incoming.sourceKey !== existing.sourceKey && !rearranged && existing.status !== 'cancelled') {
        const owner = visitsBySource.get(incoming.sourceKey)
        if (!owner || owner.id === existing.id) changes.sourceKey = incoming.sourceKey
      }
      if (Object.keys(changes).length) {
        const previous = {}
        for (const field of Object.keys(changes)) previous[field] = existing[field]
        updateVisits.push({ id: visitId, changes, previous })
        Object.assign(existing, changes)
      }
    }

    for (const location of uniqueLocations) {
      const prior = locations.find((item) => item.visitId === visitId && sameLocation(item, location))
        || locations.find((item) => item.sourceKey === location.sourceKey)
      if (!prior) {
        const created = {
          id: createId('wsl'),
          visitId,
          active: true,
          ...location,
        }
        createLocations.push(created)
        locations.push(created)
        continue
      }
      const changes = {}
      if (prior.visitId !== visitId) {
        const priorVisit = visitsById.get(prior.visitId)
        if (priorVisit && !visitWasRearranged(priorVisit) && priorVisit.status !== 'cancelled') changes.visitId = visitId
      }
      for (const field of ['address', 'postcode', 'estateName', 'meetingPointRaw', 'meetingPointAlt', 'sourceRowNumber', 'legacySlot']) {
        if (location[field] != null && location[field] !== '' && location[field] !== prior[field]) changes[field] = location[field]
      }
      const manual = prior.blockMatchMethod === 'manual'
      if (!manual && location.blockMatchMethod && location.blockMatchMethod !== prior.blockMatchMethod) {
        changes.blockId = location.blockId
        changes.blockMatchMethod = location.blockMatchMethod
        changes.sourceBlockRef = location.sourceBlockRef
      } else if (!manual && location.blockId && location.blockId !== prior.blockId) {
        changes.blockId = location.blockId
        changes.blockMatchMethod = location.blockMatchMethod
        changes.sourceBlockRef = location.sourceBlockRef
      }
      if (Object.keys(changes).length) {
        const previous = {}
        for (const field of Object.keys(changes)) previous[field] = prior[field]
        updateLocations.push({ id: prior.id, changes, previous })
        Object.assign(prior, changes)
      }
    }

    resolvedVisits.push({
      ...incoming,
      id: visitId,
      walkaboutCode,
      locations: uniqueLocations,
    })
  }

  return { createVisits, updateVisits, createLocations, updateLocations, warnings, resolvedVisits }
}
