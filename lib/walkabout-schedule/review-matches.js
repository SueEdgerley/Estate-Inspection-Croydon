function proposedInspections(matches) {
  return (matches || []).filter((match) => (
    match
    && match.id
    && match.reviewState === 'proposed'
    && match.matchKind === 'inspection'
  ))
}

/** Proposed inspection rows that share a scheduled block or a submitted walkabout. */
export function competingMatchIds(matches) {
  const proposed = proposedInspections(matches)
  const byLocation = new Map()
  const byInspection = new Map()
  for (const match of proposed) {
    byLocation.set(match.locationId, (byLocation.get(match.locationId) || 0) + 1)
    if (match.inspectionId) {
      byInspection.set(match.inspectionId, (byInspection.get(match.inspectionId) || 0) + 1)
    }
  }
  const competing = new Set()
  for (const match of proposed) {
    const sharesLocation = (byLocation.get(match.locationId) || 0) > 1
    const sharesInspection = Boolean(match.inspectionId) && (byInspection.get(match.inspectionId) || 0) > 1
    if (sharesLocation || sharesInspection) competing.add(match.id)
  }
  return competing
}

export function confirmSelectionMessage({ confirmedCount = 0, skipped = [], failed = [] } = {}) {
  const parts = []
  if (confirmedCount) {
    parts.push(`Confirmed ${confirmedCount} ${confirmedCount === 1 ? 'match' : 'matches'}.`)
  }
  const competing = skipped.filter((item) => item.reason === 'competing')
  if (competing.length) {
    parts.push(competing.length === 1
      ? '1 row has another possible inspection and was left for individual review.'
      : `${competing.length} rows have another possible inspection and were left for individual review.`)
  }
  if (failed.length) {
    const reasons = [...new Set(failed.map((item) => item.error).filter(Boolean))]
    const count = `${failed.length} ${failed.length === 1 ? 'match was' : 'matches were'} not saved.`
    parts.push(reasons.length ? `${count} ${reasons.join(' ')}` : count)
  }
  if (!parts.length) return 'No matches were confirmed.'
  return parts.join(' ')
}
