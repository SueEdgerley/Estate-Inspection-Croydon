import { visitWasRearranged } from './import-plan.js'

const VISIT_DATE_FIELDS = new Set(['scheduledDate', 'originalScheduledDate', 'status', 'sourceKey'])
const BLOCK_FIELDS = new Set(['blockId', 'blockMatchMethod', 'sourceBlockRef'])

function same(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export function importJournal(plan) {
  return {
    createdVisitIds: plan.createVisits.map((visit) => visit.id),
    createdLocationIds: plan.createLocations.map((location) => location.id),
    visitChanges: plan.updateVisits.map((update) => ({
      id: update.id,
      before: update.previous || {},
      after: update.changes,
    })),
    locationChanges: plan.updateLocations.map((update) => ({
      id: update.id,
      before: update.previous || {},
      after: update.changes,
    })),
  }
}

export function planImportReversal({ journal, visits, locations, matches }) {
  if (!journal || !Array.isArray(journal.createdVisitIds) || !Array.isArray(journal.createdLocationIds)) {
    const error = new Error('This import cannot be reversed because it has no change record.')
    error.code = 'NOT_REVERSIBLE'
    throw error
  }
  const visitById = new Map(visits.map((visit) => [visit.id, visit]))
  const locationById = new Map(locations.map((location) => [location.id, location]))
  const confirmed = new Set(
    matches.filter((match) => match.reviewState === 'confirmed').map((match) => match.locationId)
  )
  const restoreVisits = []
  const restoreLocations = []
  const kept = []

  for (const change of journal.visitChanges || []) {
    const visit = visitById.get(change.id)
    if (!visit) continue
    const protectDates = visitWasRearranged(visit) || visit.status === 'cancelled'
    const restore = {}
    for (const [field, after] of Object.entries(change.after || {})) {
      if (protectDates && VISIT_DATE_FIELDS.has(field)) {
        kept.push({
          type: visit.status === 'cancelled' ? 'kept_cancelled_visit' : 'kept_rearranged_date',
          id: visit.id,
          field,
        })
        continue
      }
      if (same(visit[field], after)) restore[field] = change.before?.[field] ?? null
      else kept.push({ type: 'kept_later_edit', id: visit.id, field })
    }
    if (Object.keys(restore).length) restoreVisits.push({ id: visit.id, changes: restore })
  }

  for (const change of journal.locationChanges || []) {
    const location = locationById.get(change.id)
    if (!location) continue
    const restore = {}
    for (const [field, after] of Object.entries(change.after || {})) {
      if (location.blockMatchMethod === 'manual' && BLOCK_FIELDS.has(field)) {
        kept.push({ type: 'kept_manual_link', id: location.id, field })
        continue
      }
      if (same(location[field], after)) restore[field] = change.before?.[field] ?? null
      else kept.push({ type: 'kept_later_edit', id: location.id, field })
    }
    if (Object.keys(restore).length) restoreLocations.push({ id: location.id, changes: restore })
  }

  const protectedVisitIds = new Set()
  for (const id of journal.createdVisitIds) {
    const visit = visitById.get(id)
    if (!visit) continue
    const ownLocations = locations.filter((location) => location.visitId === id)
    const reasons = []
    if (visit.status === 'cancelled') reasons.push('kept_cancelled_visit')
    if (visitWasRearranged(visit)) reasons.push('kept_rearranged_date')
    if (ownLocations.some((location) => confirmed.has(location.id))) reasons.push('kept_confirmed_completion')
    if (ownLocations.some((location) => location.blockMatchMethod === 'manual')) reasons.push('kept_manual_link')
    if (reasons.length) {
      protectedVisitIds.add(id)
      for (const type of reasons) kept.push({ type, id })
    }
  }

  const deleteLocationIds = []
  for (const id of journal.createdLocationIds) {
    const location = locationById.get(id)
    if (!location || protectedVisitIds.has(location.visitId)) continue
    if (confirmed.has(id)) {
      kept.push({ type: 'kept_confirmed_completion', id })
      continue
    }
    if (location.blockMatchMethod === 'manual') {
      kept.push({ type: 'kept_manual_link', id })
      continue
    }
    deleteLocationIds.push(id)
  }

  const deleting = new Set(deleteLocationIds)
  const deleteVisitIds = []
  for (const id of journal.createdVisitIds) {
    if (protectedVisitIds.has(id) || !visitById.has(id)) continue
    const remaining = locations.filter((location) => location.visitId === id && !deleting.has(location.id))
    if (remaining.length) {
      kept.push({ type: 'kept_visit_with_records', id })
      continue
    }
    deleteVisitIds.push(id)
  }

  return { restoreVisits, restoreLocations, deleteLocationIds, deleteVisitIds, kept }
}
