import { parseLooseDate } from './normalise.js'

function coded(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

function stamp(now) {
  return now || new Date().toISOString()
}

export function rearrangeVisit(visit, { scheduledDate, note, by, now }) {
  if (!visit) throw coded('Visit not found.', 'NOT_FOUND')
  if (visit.status === 'cancelled') {
    throw coded('A cancelled visit keeps its original date. Give the replacement a new walkabout ID.', 'CANCELLED')
  }
  const nextDate = parseLooseDate(scheduledDate)
  if (!nextDate) throw coded('Enter the new scheduled date.', 'DATE_REQUIRED')
  if (nextDate === visit.scheduledDate) throw coded('That is already the scheduled date.', 'UNCHANGED')
  const at = stamp(now)
  const actor = String(by || '').trim() || 'unknown'
  return {
    ...visit,
    originalScheduledDate: visit.originalScheduledDate,
    scheduledDate: nextDate,
    walkaboutCode: visit.walkaboutCode,
    eventLog: [
      ...(visit.eventLog || []),
      {
        at,
        by: actor,
        action: 'rescheduled',
        from: visit.scheduledDate,
        to: nextDate,
        note: String(note || '').trim(),
        originalScheduledDate: visit.originalScheduledDate,
      },
    ],
  }
}

export function cancelVisit(visit, { note, by, now }) {
  if (!visit) throw coded('Visit not found.', 'NOT_FOUND')
  if (visit.status === 'cancelled') throw coded('This visit is already cancelled.', 'UNCHANGED')
  const at = stamp(now)
  const actor = String(by || '').trim() || 'unknown'
  return {
    ...visit,
    originalScheduledDate: visit.originalScheduledDate,
    status: 'cancelled',
    cancelNote: String(note || '').trim() || null,
    cancelledAt: at,
    cancelledBy: actor,
    eventLog: [
      ...(visit.eventLog || []),
      {
        at,
        by: actor,
        action: 'cancelled',
        note: String(note || '').trim(),
        originalScheduledDate: visit.originalScheduledDate,
        scheduledDate: visit.scheduledDate,
      },
    ],
  }
}

export function buildExternalCompletion({ locationId, completedOn, evidenceNote, evidenceReference, recordedBy, now }) {
  const note = String(evidenceNote || '').trim()
  if (!note) throw coded('A note of the supporting evidence is required.', 'EVIDENCE_REQUIRED')
  const date = parseLooseDate(completedOn)
  if (!date) throw coded('Enter the date the walkabout was completed.', 'DATE_REQUIRED')
  const at = stamp(now)
  const actor = String(recordedBy || '').trim() || 'unknown'
  const reference = String(evidenceReference || '').trim() || null
  return {
    locationId,
    matchKind: 'external',
    reviewState: 'confirmed',
    inspectionId: null,
    matchMethod: 'external',
    confidence: 'external',
    dateDeltaDays: null,
    completedOn: date,
    evidenceNote: note,
    evidenceReference: reference,
    recordedBy: actor,
    recordedAt: at,
    auditLog: [{
      at,
      by: actor,
      action: 'recorded_external_completion',
      completedOn: date,
      evidenceNote: note,
      evidenceReference: reference,
    }],
  }
}

export function reviseExternalCompletion(existing, input) {
  if (!existing || existing.matchKind !== 'external') {
    throw coded('Only a walkabout recorded outside the app can be revised here.', 'NOT_EXTERNAL')
  }
  const next = buildExternalCompletion({ ...input, locationId: existing.locationId })
  return {
    ...existing,
    completedOn: next.completedOn,
    evidenceNote: next.evidenceNote,
    evidenceReference: next.evidenceReference,
    recordedBy: next.recordedBy,
    recordedAt: next.recordedAt,
    auditLog: [
      ...(existing.auditLog || []),
      {
        at: next.recordedAt,
        by: next.recordedBy,
        action: 'revised_external_completion',
        previous: {
          completedOn: existing.completedOn,
          evidenceNote: existing.evidenceNote,
          evidenceReference: existing.evidenceReference,
        },
        completedOn: next.completedOn,
        evidenceNote: next.evidenceNote,
        evidenceReference: next.evidenceReference,
      },
    ],
  }
}

export function confirmProposedMatch(match, othersForLocation, { by, now } = {}) {
  if (!match || match.matchKind !== 'inspection') throw coded('Only an inspection match can be confirmed here.', 'NOT_INSPECTION')
  if (match.reviewState === 'rejected') throw coded('This match was rejected.', 'REJECTED')
  const at = stamp(now)
  const actor = String(by || '').trim() || 'unknown'
  if (match.reviewState === 'confirmed') return { match, retired: [] }
  return {
    match: {
      ...match,
      reviewState: 'confirmed',
      reviewedBy: actor,
      reviewedAt: at,
      auditLog: [...(match.auditLog || []), { at, by: actor, action: 'confirmed' }],
    },
    retired: (othersForLocation || [])
      .filter((item) => item.id !== match.id && item.reviewState === 'proposed')
      .map((item) => ({
        ...item,
        reviewState: 'rejected',
        reviewedBy: actor,
        reviewedAt: at,
        auditLog: [...(item.auditLog || []), { at, by: actor, action: 'rejected', reason: 'Another match was confirmed for this location.' }],
      })),
  }
}

export function linkLocationBlock(location, block, { by, now } = {}) {
  if (!location) throw coded('Scheduled location not found.', 'NOT_FOUND')
  if (!block?.id) throw coded('Choose a block from the catalogue.', 'BLOCK_REQUIRED')
  if (location.blockId === block.id && location.blockMatchMethod === 'manual') {
    throw coded('This location is already linked to that block.', 'UNCHANGED')
  }
  const at = stamp(now)
  const actor = String(by || '').trim() || 'unknown'
  return {
    changes: {
      blockId: block.id,
      blockMatchMethod: 'manual',
      sourceBlockRef: block.id,
    },
    event: {
      at,
      by: actor,
      action: 'block_linked',
      locationId: location.id,
      address: location.address || '',
      postcode: location.postcode || '',
      fromBlockId: location.blockId || null,
      fromMethod: location.blockMatchMethod || null,
      toBlockId: block.id,
      toBlockName: block.name || '',
    },
  }
}

export function rejectProposedMatch(match, { by, now } = {}) {
  if (!match) throw coded('Match not found.', 'NOT_FOUND')
  if (match.reviewState === 'confirmed' && match.matchKind === 'external') {
    throw coded('Remove an outside-the-app record by revising it, not by rejecting an inspection.', 'NOT_INSPECTION')
  }
  const at = stamp(now)
  const actor = String(by || '').trim() || 'unknown'
  return {
    ...match,
    reviewState: 'rejected',
    reviewedBy: actor,
    reviewedAt: at,
    auditLog: [...(match.auditLog || []), { at, by: actor, action: 'rejected' }],
  }
}
