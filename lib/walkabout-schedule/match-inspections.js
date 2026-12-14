import { daysBetween } from './financial-year.js'
import { MATCH_WINDOW_DAYS } from './constants.js'
import { normPostcode, normText } from './normalise.js'
import {
  isSubmittedInspectionRow,
  isWalkaboutInspectionRow,
  londonDateKey,
} from '../walkabout-draft-submission-status.js'

function inspectionDateKey(inspection) {
  return (
    londonDateKey(inspection.inspection_start_time || inspection.inspectionStartTime)
    || londonDateKey(inspection.submitted_at || inspection.submittedAt)
    || londonDateKey(inspection.planned_date || inspection.plannedDate || inspection.answers?.ew_q_planned_date)
  )
}

function isCandidateInspection(inspection) {
  if (!inspection || inspection.superseded_by || inspection.supersededBy) return false
  if (!isSubmittedInspectionRow(inspection)) return false
  if (isWalkaboutInspectionRow(inspection)) return true
  return String(inspection.work_type || inspection.workType || '') === 'housing_walkabout'
}

function locationMethod(location, inspection) {
  if (location.blockId && (inspection.block_id || inspection.blockId) && location.blockId === (inspection.block_id || inspection.blockId)) {
    return 'block_id'
  }
  const left = normText(location.address)
  const right = normText(inspection.block_name || inspection.blockName || inspection.location_label || inspection.locationLabel)
  if (!left || !right || left !== right) return null
  const locationCode = normPostcode(location.postcode)
  const inspectionCode = normPostcode(inspection.block_postcode || inspection.blockPostcode || inspection.answer_postcode || inspection.answerPostcode)
  if (locationCode && inspectionCode && locationCode !== inspectionCode) return null
  return 'name'
}

function uncertainReason(candidate, candidates) {
  if (candidates.length > 1) return 'More than one submitted walkabout is close to this visit. Confirm the right one.'
  if (candidate.method !== 'block_id') return 'Matched on the address text. Confirm it is the same block.'
  if (candidate.delta !== 0) return 'The submitted walkabout is within 21 days of the schedule, not on the scheduled day. Confirm it is this visit.'
  return 'Confirm this is the same walkabout.'
}

function officerNote(visit, inspection) {
  const scheduled = normText(visit.housingOfficerName)
  const actual = normText(inspection.inspector_name || inspection.inspectorName)
  if (!scheduled || !actual || scheduled === 'vacant' || scheduled === actual) return ''
  return 'The inspector name differs from the scheduled housing officer.'
}

export function matchCountsAsComplete(match) {
  if (!match || match.reviewState !== 'confirmed') return false
  if (match.matchKind === 'external') {
    return Boolean(String(match.evidenceNote || '').trim() && match.completedOn)
  }
  return match.matchKind === 'inspection' && Boolean(match.inspectionId)
}

export function proposeInspectionMatches({ locations, visits, inspections, existingMatches = [] }) {
  const visitById = new Map(visits.map((visit) => [visit.id, visit]))
  const rejected = new Set(
    existingMatches
      .filter((match) => match.reviewState === 'rejected' && match.inspectionId)
      .map((match) => `${match.locationId}|${match.inspectionId}`)
  )
  const taken = new Set(
    existingMatches
      .filter((match) => match.reviewState === 'confirmed' && match.matchKind === 'inspection' && match.inspectionId)
      .map((match) => match.inspectionId)
  )
  const confirmedLocations = new Set(
    existingMatches.filter((match) => matchCountsAsComplete(match)).map((match) => match.locationId)
  )
  const walkabouts = (inspections || []).filter(isCandidateInspection)
  const ordered = [...locations]
    .filter((location) => location.active !== false && !confirmedLocations.has(location.id))
    .sort((a, b) => String(a.address).localeCompare(String(b.address)) || String(a.id).localeCompare(String(b.id)))

  const proposals = []
  for (const location of ordered) {
    const visit = visitById.get(location.visitId)
    if (!visit || visit.status === 'cancelled' || !visit.scheduledDate) continue
    const candidates = []
    for (const inspection of walkabouts) {
      if (taken.has(inspection.id)) continue
      if (rejected.has(`${location.id}|${inspection.id}`)) continue
      const method = locationMethod(location, inspection)
      if (!method) continue
      const inspectedOn = inspectionDateKey(inspection)
      if (!inspectedOn) continue
      const delta = daysBetween(visit.scheduledDate, inspectedOn)
      if (delta == null || Math.abs(delta) > MATCH_WINDOW_DAYS) continue
      candidates.push({ inspection, method, delta, inspectedOn })
    }
    const blockExact = candidates.filter((candidate) => candidate.method === 'block_id' && candidate.delta === 0)
    const auto = blockExact.length === 1
      && candidates.length === 1
      && !officerNote(visit, blockExact[0].inspection)
    if (auto) taken.add(blockExact[0].inspection.id)
    for (const candidate of candidates) {
      const confirmed = auto && candidate.inspection.id === blockExact[0].inspection.id
      proposals.push({
        locationId: location.id,
        inspectionId: candidate.inspection.id,
        matchKind: 'inspection',
        reviewState: confirmed ? 'confirmed' : 'proposed',
        matchMethod: candidate.method,
        confidence: confirmed ? 'exact' : (candidate.delta === 0 ? 'same_day' : 'window'),
        dateDeltaDays: candidate.delta,
        reason: confirmed
          ? 'One submitted walkabout for this block on the scheduled date.'
          : uncertainReason(candidate, candidates),
        officerNote: officerNote(visit, candidate.inspection),
      })
    }
  }
  return proposals
}

export function mergeMatchProposals(existingMatches, proposals) {
  const byPair = new Map()
  for (const match of existingMatches) {
    if (match.inspectionId) byPair.set(`${match.locationId}|${match.inspectionId}`, match)
  }
  const insert = []
  const update = []
  const seen = new Set()
  for (const proposal of proposals) {
    const key = `${proposal.locationId}|${proposal.inspectionId}`
    seen.add(key)
    const previous = byPair.get(key)
    if (!previous) {
      insert.push(proposal)
      continue
    }
    if (previous.reviewState === 'confirmed' || previous.reviewState === 'rejected') continue
    update.push({
      id: previous.id,
      changes: {
        reviewState: proposal.reviewState,
        matchMethod: proposal.matchMethod,
        confidence: proposal.confidence,
        dateDeltaDays: proposal.dateDeltaDays,
        reason: proposal.reason,
      },
    })
  }
  const retireProposed = existingMatches
    .filter((match) => match.reviewState === 'proposed' && match.inspectionId && !seen.has(`${match.locationId}|${match.inspectionId}`))
    .map((match) => match.id)
  return { insert, update, retireProposed }
}
