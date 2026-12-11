import { matchBlock, matchBlockById } from './block-match.js'
import { normaliseWalkaboutCode, stableKey } from './ids.js'
import { clusterMeetingPoints, similarMeetingPoint } from './meeting-points.js'
import { mostCommon, normPostcode, normText } from './normalise.js'

function attachBlock(location, blocks) {
  if (location.sourceBlockRef) {
    const byId = matchBlockById(location.sourceBlockRef, blocks)
    if (byId.blockId) {
      return { ...location, blockId: byId.blockId, blockMatchMethod: byId.method, sourceBlockRef: byId.sourceBlockRef }
    }
    const byAddress = matchBlock(location.address, location.postcode, blocks)
    if (byAddress.blockId) {
      return { ...location, blockId: byAddress.blockId, blockMatchMethod: byAddress.method, sourceBlockRef: location.sourceBlockRef }
    }
    return { ...location, blockId: null, blockMatchMethod: byId.method, sourceBlockRef: location.sourceBlockRef }
  }
  const byAddress = matchBlock(location.address, location.postcode, blocks)
  return { ...location, blockId: byAddress.blockId, blockMatchMethod: byAddress.method, sourceBlockRef: null }
}

function locationRecord(occurrence, walkaboutCode) {
  const sourceKey = walkaboutCode
    ? stableKey('tpl-loc', [
      walkaboutCode,
      occurrence.sourceBlockRef || normText(occurrence.address),
      normPostcode(occurrence.postcode),
    ])
    : stableKey('legacy-loc', [normText(occurrence.address), normPostcode(occurrence.postcode), occurrence.slot])
  return {
    sourceKey,
    sourceRowNumber: occurrence.rowNumber,
    legacySlot: occurrence.slot ?? null,
    address: String(occurrence.address || '').trim(),
    postcode: String(occurrence.postcode || '').trim(),
    estateName: String(occurrence.estateName || '').trim(),
    sourceBlockRef: occurrence.sourceBlockRef || null,
    meetingPointRaw: String(occurrence.meetingRaw || '').trim(),
    meetingPointAlt: String(occurrence.meetingAlt || '').trim(),
  }
}

function buildVisit(occurrences, { sourceKey, walkaboutCode, sourceType, legacyGroupKey }) {
  const dates = occurrences.map((item) => item.date).filter(Boolean)
  const variants = []
  for (const item of occurrences) {
    for (const value of [item.meetingRaw, item.meetingAlt]) {
      const text = String(value || '').trim()
      if (text && !variants.some((existing) => normText(existing) === normText(text))) variants.push(text)
    }
  }
  return {
    sourceKey,
    walkaboutCode: walkaboutCode || '',
    sourceType,
    legacyGroupKey: legacyGroupKey || null,
    originalScheduledDate: mostCommon(dates) || dates[0] || '',
    startTime: mostCommon(occurrences.map((item) => item.startTime)) || '',
    meetingPoint: mostCommon(occurrences.map((item) => item.meetingRaw)) || variants[0] || '',
    meetingPointVariants: variants,
    housingOfficerName: mostCommon(occurrences.map((item) => item.officer)) || '',
    tenancyOperationalManager: mostCommon(occurrences.map((item) => item.tom)) || '',
    estateTeamManager: mostCommon(occurrences.map((item) => item.etm)) || '',
    rioName: mostCommon(occurrences.map((item) => item.rio)) || '',
    locations: occurrences.map((item) => locationRecord(item, walkaboutCode)),
    dateValues: [...new Set(dates)],
  }
}

function dedupeLocations(visits) {
  const duplicates = []
  const prepared = []
  for (const visit of visits) {
    const seen = new Set()
    const locations = []
    for (const location of visit.locations) {
      if (seen.has(location.sourceKey)) {
        duplicates.push({
          address: location.address,
          postcode: location.postcode,
          sourceRowNumber: location.sourceRowNumber,
          legacySlot: location.legacySlot,
        })
        continue
      }
      seen.add(location.sourceKey)
      locations.push(location)
    }
    if (locations.length) prepared.push({ ...visit, locations })
  }
  return { visits: prepared, duplicates }
}

function withBlocks(visits, blocks) {
  return visits.map((visit) => ({
    ...visit,
    locations: visit.locations.map((location) => attachBlock(location, blocks)),
  }))
}

export function groupLegacyOccurrences(occurrences, blocks = []) {
  const visits = []
  const missingMeetingPoint = []
  const byCode = new Map()
  const buckets = new Map()

  for (const occurrence of occurrences) {
    if (occurrence.unparsedDate) continue
    if (!occurrence.date || !normText(occurrence.address)) continue
    if (occurrence.walkaboutCode) {
      const code = occurrence.walkaboutCode
      if (!byCode.has(code)) byCode.set(code, [])
      byCode.get(code).push(occurrence)
      continue
    }
    if (!normText(occurrence.meetingRaw) && !normText(occurrence.meetingAlt)) {
      missingMeetingPoint.push({
        address: occurrence.address,
        postcode: occurrence.postcode,
        date: occurrence.date,
        officer: occurrence.officer,
        rowNumber: occurrence.rowNumber,
      })
      const sourceKey = stableKey('legacy-visit', [
        occurrence.date,
        normText(occurrence.officer),
        occurrence.startTime,
        'solo',
        normText(occurrence.address),
        normPostcode(occurrence.postcode),
        occurrence.slot,
      ])
      visits.push(buildVisit([occurrence], {
        sourceKey,
        sourceType: 'legacy_workbook',
        legacyGroupKey: sourceKey,
      }))
      continue
    }
    const bucketKey = [occurrence.date, normText(occurrence.officer), occurrence.startTime, occurrence.slot].join('|')
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, [])
    buckets.get(bucketKey).push(occurrence)
  }

  for (const [code, group] of byCode) {
    visits.push(buildVisit(group, {
      sourceKey: `code:${code}`,
      walkaboutCode: code,
      sourceType: 'legacy_workbook',
    }))
  }

  for (const group of buckets.values()) {
    const clusters = clusterMeetingPoints(group.map((item) => item.meetingRaw || item.meetingAlt))
    const assigned = new Set()
    for (const cluster of clusters) {
      const members = group.filter((item) => !assigned.has(item) && cluster.some((point) => {
        const raw = item.meetingRaw || item.meetingAlt
        return normText(point) === normText(raw) || similarMeetingPoint(point, raw)
      }))
      members.forEach((member) => assigned.add(member))
      if (!members.length) continue
      const canonical = normText(mostCommon(members.map((item) => item.meetingRaw || item.meetingAlt)))
      const sample = members[0]
      const sourceKey = stableKey('legacy-visit', [
        sample.date,
        normText(sample.officer),
        sample.startTime,
        canonical,
        sample.slot,
      ])
      visits.push(buildVisit(members, {
        sourceKey,
        sourceType: 'legacy_workbook',
        legacyGroupKey: sourceKey,
      }))
    }
    for (const item of group) {
      if (assigned.has(item)) continue
      const sourceKey = stableKey('legacy-visit', [
        item.date,
        normText(item.officer),
        item.startTime,
        normText(item.meetingRaw || item.meetingAlt),
        item.slot,
        normText(item.address),
      ])
      visits.push(buildVisit([item], {
        sourceKey,
        sourceType: 'legacy_workbook',
        legacyGroupKey: sourceKey,
      }))
    }
  }

  const deduped = dedupeLocations(visits)
  return {
    kind: 'legacy_workbook',
    visits: withBlocks(deduped.visits, blocks),
    findings: {
      duplicates: deduped.duplicates,
      missingMeetingPoint,
      unparsedDates: occurrences.filter((item) => item.unparsedDate).length,
      vacantRows: occurrences.filter((item) => normText(item.officer) === 'vacant' && item.date && !item.unparsedDate).length,
    },
  }
}

function scheduleFieldsFilled(row) {
  return [row.date, row.officer, row.meetingPoint, row.startTime, row.tom, row.etm, row.rio].some((value) => String(value || '').trim())
}

export function groupStandardRecords(records, blocks = []) {
  const ignoredBlankRows = []
  const missingWalkaboutId = []
  const missingDate = []
  const byCode = new Map()

  for (const row of records) {
    const code = normaliseWalkaboutCode(row.walkaboutId)
    const hasSchedule = scheduleFieldsFilled(row)
    if (!code && !hasSchedule) {
      ignoredBlankRows.push(row.rowNumber)
      continue
    }
    if (!code) {
      missingWalkaboutId.push({
        rowNumber: row.rowNumber,
        address: row.address || '',
        blockId: row.blockId || '',
      })
      continue
    }
    if (!row.date) {
      missingDate.push({ rowNumber: row.rowNumber, walkaboutId: code, address: row.address || '' })
      continue
    }
    if (!byCode.has(code)) byCode.set(code, [])
    byCode.get(code).push(row)
  }

  const visits = []
  for (const [code, group] of byCode) {
    const occurrences = group.map((row) => ({
      rowNumber: row.rowNumber,
      slot: null,
      address: row.address,
      postcode: row.postcode,
      estateName: row.estate,
      officer: row.officer,
      tom: row.tom,
      etm: row.etm,
      rio: row.rio,
      date: row.date,
      startTime: row.startTime,
      meetingRaw: row.meetingPoint,
      meetingAlt: '',
      sourceBlockRef: row.blockId,
      walkaboutCode: code,
    }))
    visits.push(buildVisit(occurrences, {
      sourceKey: `code:${code}`,
      walkaboutCode: code,
      sourceType: 'standard_template',
    }))
  }

  const deduped = dedupeLocations(visits)
  return {
    kind: 'standard_template',
    visits: withBlocks(deduped.visits, blocks),
    findings: {
      duplicates: deduped.duplicates,
      ignoredBlankRows,
      missingWalkaboutId,
      missingDate,
      vacantRows: records.filter((row) => normText(row.officer) === 'vacant' && normaliseWalkaboutCode(row.walkaboutId)).length,
    },
  }
}
