import { normPostcode, normText } from './normalise.js'

function coded(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

function samePlace(left, right) {
  return normText(left.address) === normText(right.address)
    && normPostcode(left.postcode) === normPostcode(right.postcode)
}

function chosenBlocks(blockIds, catalogue) {
  const ids = []
  for (const value of blockIds || []) {
    const id = String(value || '').trim()
    if (!id || ids.includes(id)) continue
    ids.push(id)
  }
  if (ids.length < 2) throw coded('Choose at least two active catalogue blocks.', 'BLOCK_REQUIRED')
  return ids.map((id) => {
    const block = (catalogue || []).find((item) => item.id === id)
    if (!block) throw coded('That block is not in the catalogue.', 'NOT_FOUND')
    if (block.active === false) throw coded('Choose active catalogue blocks.', 'BLOCK_REQUIRED')
    return block
  })
}

function splitSourceKey(locationId, blockId) {
  return `split:${locationId}:${blockId}`
}

export function planLocationSplit({
  location,
  locations = [],
  visits = [],
  catalogue = [],
  blockIds,
  sameAddress = false,
  createId,
  by,
  now,
}) {
  if (!location) throw coded('Scheduled location not found.', 'NOT_FOUND')
  const blocks = chosenBlocks(blockIds, catalogue)
  if (location.blockId && location.blockId !== blocks[0].id) {
    throw coded('This location is already linked to a different block.', 'CONFLICT')
  }
  const visitsById = new Map(visits.map((visit) => [visit.id, visit]))
  const targets = [location]
  if (sameAddress) {
    for (const other of locations) {
      if (!other || other.id === location.id || other.blockId || other.active === false) continue
      if (samePlace(other, location)) targets.push(other)
    }
  }

  const updateLocations = []
  const createLocations = []
  const visitUpdates = []
  const at = now || new Date().toISOString()
  const actor = String(by || '').trim() || 'unknown'
  const dates = []

  for (const target of targets) {
    const visit = visitsById.get(target.visitId)
    if (!visit) throw coded('The visit for that location was not found.', 'NOT_FOUND')
    const onVisit = locations.filter((item) => item.visitId === visit.id && item.active !== false)
    const resulting = []
    blocks.forEach((block, index) => {
      if (index === 0) {
        const changes = {}
        if (target.blockId !== block.id) changes.blockId = block.id
        if (target.address !== block.name) changes.address = block.name
        if ((target.postcode || '') !== (block.postcode || '')) changes.postcode = block.postcode || ''
        if (target.blockMatchMethod !== 'manual') changes.blockMatchMethod = 'manual'
        if (target.sourceBlockRef !== block.id) changes.sourceBlockRef = block.id
        if (Object.keys(changes).length) {
          const previous = {}
          for (const field of Object.keys(changes)) previous[field] = target[field]
          updateLocations.push({ id: target.id, changes, previous })
        }
        resulting.push({
          action: Object.keys(changes).length ? 'update' : 'already',
          locationId: target.id,
          blockId: block.id,
          address: block.name,
          postcode: block.postcode || '',
        })
        return
      }
      const sourceKey = splitSourceKey(target.id, block.id)
      const existing = onVisit.find((item) => item.sourceKey === sourceKey || item.blockId === block.id)
        || createLocations.find((item) => item.visitId === visit.id && item.blockId === block.id)
      if (existing) {
        resulting.push({
          action: 'already',
          locationId: existing.id,
          blockId: block.id,
          address: block.name,
          postcode: block.postcode || '',
        })
        return
      }
      const created = {
        id: createId('wsl'),
        visitId: visit.id,
        sourceKey,
        sourceRowNumber: target.sourceRowNumber ?? null,
        legacySlot: target.legacySlot ?? null,
        address: block.name,
        postcode: block.postcode || '',
        estateName: block.estateName || target.estateName || '',
        blockId: block.id,
        sourceBlockRef: block.id,
        blockMatchMethod: 'manual',
        meetingPointRaw: target.meetingPointRaw || '',
        meetingPointAlt: target.meetingPointAlt || '',
        active: true,
      }
      createLocations.push(created)
      resulting.push({
        action: 'create',
        locationId: created.id,
        blockId: block.id,
        address: block.name,
        postcode: block.postcode || '',
      })
    })
    const changed = resulting.some((item) => item.action !== 'already')
    if (changed) {
      const event = {
        at,
        by: actor,
        action: 'location_split',
        locationId: target.id,
        originalAddress: target.address,
        originalPostcode: target.postcode || '',
        walkaboutCode: visit.walkaboutCode,
        blocks: blocks.map((block) => ({ id: block.id, name: block.name, postcode: block.postcode || '' })),
      }
      const existingUpdate = visitUpdates.find((item) => item.id === visit.id)
      const eventLog = existingUpdate
        ? [...existingUpdate.eventLog, event]
        : [...(visit.eventLog || []), event]
      if (existingUpdate) {
        existingUpdate.eventLog = eventLog
        existingUpdate.changes = { eventLog }
      } else {
        visitUpdates.push({ id: visit.id, changes: { eventLog }, eventLog })
      }
    }
    dates.push({
      locationId: target.id,
      visitId: visit.id,
      walkaboutCode: visit.walkaboutCode,
      scheduledDate: visit.scheduledDate,
      originalScheduledDate: visit.originalScheduledDate,
      meetingPoint: visit.meetingPoint || '',
      housingOfficerName: visit.housingOfficerName || '',
      startTime: visit.startTime || '',
      originalAddress: target.address,
      originalPostcode: target.postcode || '',
      changed,
      locations: resulting,
    })
  }

  return {
    originalAddress: location.address,
    originalPostcode: location.postcode || '',
    blocks: blocks.map((block) => ({ id: block.id, name: block.name, postcode: block.postcode || '' })),
    dates,
    updateLocations,
    createLocations,
    visitUpdates: visitUpdates.map((item) => ({ id: item.id, changes: { eventLog: item.eventLog } })),
    unchanged: dates.every((item) => !item.changed),
  }
}
