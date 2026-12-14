import { mergeMatchProposals, proposeInspectionMatches } from './match-inspections.js'
import { buildQuarterReport } from './performance.js'
import { assemblePreview } from './preview.js'
import { londonToday } from './financial-year.js'
import {
  buildExternalCompletion,
  cancelVisit,
  confirmProposedMatch,
  linkLocationBlock,
  rearrangeVisit,
  rejectProposedMatch,
  reviseExternalCompletion,
} from './decisions.js'
import { normPostcode, normText } from './normalise.js'
import { planImportReversal } from './reverse-import.js'
import { planLocationSplit } from './split-location.js'
import { newScheduleId } from './ids.js'
import {
  applyImportReversal,
  applyLocationSplit,
  applyMatchMerge,
  applySchedulePlan,
  insertMatch,
  loadBlocks,
  loadImport,
  loadSchedule,
  loadStaff,
  loadWalkaboutInspections,
  saveLocationLink,
  saveMatch,
  saveVisit,
  scheduleTablesReady,
  tablesMissingError,
  withScheduleClient,
} from './store.js'
import { buildStandardTemplateBuffer, readScheduleWorkbook } from './workbook.js'
import { buildWebsiteExportBuffer } from './website-export.js'

async function readContext(client) {
  const ready = await scheduleTablesReady(client)
  const blocks = await loadBlocks(client)
  const inspections = await loadWalkaboutInspections(client)
  const schedule = ready ? await loadSchedule(client) : { visits: [], locations: [], matches: [], latestImport: null }
  return { ready, blocks, inspections, schedule }
}

export async function previewWorkbook(buffer) {
  return withScheduleClient(async (client) => {
    const context = await readContext(client)
    const grouped = await readScheduleWorkbook(buffer, context.blocks)
    const preview = assemblePreview({
      grouped,
      existingVisits: context.schedule.visits,
      existingLocations: context.schedule.locations,
      existingMatches: context.schedule.matches,
      inspections: context.inspections,
    })
    return publicPreview(preview, context.ready)
  })
}

function publicPreview(preview, tablesReady) {
  return {
    kind: preview.kind,
    tablesReady,
    counts: preview.counts,
    findings: preview.findings,
    proposals: preview.proposals,
  }
}

export async function commitWorkbook(buffer, { fileName, importedBy }) {
  return withScheduleClient(async (client) => {
    const ready = await scheduleTablesReady(client)
    if (!ready) tablesMissingError()
    const blocks = await loadBlocks(client)
    const inspections = await loadWalkaboutInspections(client)
    const schedule = await loadSchedule(client)
    const grouped = await readScheduleWorkbook(buffer, blocks)
    const preview = assemblePreview({
      grouped,
      existingVisits: schedule.visits,
      existingLocations: schedule.locations,
      existingMatches: schedule.matches,
      inspections,
    })
    const summary = publicPreview(preview, true)
    await applySchedulePlan(client, {
      plan: preview.plan,
      summary,
      fileName,
      importedBy,
      sourceType: grouped.kind,
    })
    const after = await loadSchedule(client)
    const merge = mergeMatchProposals(after.matches, proposeInspectionMatches({
      locations: after.locations,
      visits: after.visits,
      inspections,
      existingMatches: after.matches,
    }))
    await applyMatchMerge(client, merge)
    return summary
  })
}

export async function quarterReport({ financialYearStart, quarter, today = londonToday() }) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const report = buildQuarterReport({
      visits: schedule.visits,
      locations: schedule.locations,
      matches: schedule.matches,
      financialYearStart,
      quarter,
      today,
    })
    const locationById = new Map(schedule.locations.map((location) => [location.id, location]))
    const visitById = new Map(schedule.visits.map((visit) => [visit.id, visit]))
    const review = schedule.matches
      .filter((match) => match.reviewState === 'proposed')
      .map((match) => {
        const location = locationById.get(match.locationId)
        const visit = location ? visitById.get(location.visitId) : null
        const audit = match.auditLog || []
        const latest = [...audit].reverse().find((event) => event.reason) || {}
        return {
          id: match.id,
          locationId: match.locationId,
          inspectionId: match.inspectionId,
          address: location?.address || '',
          postcode: location?.postcode || '',
          walkaboutCode: visit?.walkaboutCode || '',
          scheduledDate: visit?.scheduledDate || '',
          dateDeltaDays: match.dateDeltaDays,
          matchMethod: match.matchMethod,
          confidence: match.confidence,
          reason: latest.reason || 'This match needs confirmation before it counts.',
          officerNote: latest.officerNote || '',
        }
      })
    const incompleteLocations = schedule.locations
      .filter((location) => location.active !== false)
      .filter((location) => !schedule.matches.some((match) => match.locationId === location.id && match.reviewState === 'confirmed'))
      .map((location) => {
        const visit = visitById.get(location.visitId)
        return {
          id: location.id,
          address: location.address,
          postcode: location.postcode,
          walkaboutCode: visit?.walkaboutCode || '',
          scheduledDate: visit?.scheduledDate || '',
          status: visit?.status || '',
        }
      })
      .filter((location) => location.status !== 'cancelled')
    const blocks = await loadBlocks(client)
    const unmatchedLocations = schedule.locations
      .filter((location) => !location.blockId)
      .map((location) => {
        const visit = visitById.get(location.visitId)
        return {
          id: location.id,
          address: location.address,
          postcode: location.postcode,
          method: location.blockMatchMethod || '',
          walkaboutCode: visit?.walkaboutCode || '',
          scheduledDate: visit?.scheduledDate || '',
        }
      })
      .sort((a, b) => a.address.localeCompare(b.address) || a.scheduledDate.localeCompare(b.scheduledDate))
    return {
      report,
      review,
      incompleteLocations,
      unmatchedLocations,
      blocks: blocks
        .filter((block) => block.active !== false)
        .map((block) => ({ id: block.id, name: block.name, postcode: block.postcode || '', active: true })),
      latestImport: schedule.latestImport,
    }
  })
}

export async function reverseImport(importId, { by } = {}) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const record = await loadImport(client, importId)
    if (!record) {
      const error = new Error('That import was not found.')
      error.code = 'NOT_FOUND'
      throw error
    }
    if (record.summary?.reversed === true) {
      const error = new Error('That import has already been reversed.')
      error.code = 'ALREADY_REVERSED'
      throw error
    }
    const schedule = await loadSchedule(client)
    const reversal = planImportReversal({
      journal: record.summary?.journal,
      visits: schedule.visits,
      locations: schedule.locations,
      matches: schedule.matches,
    })
    const applied = await applyImportReversal(client, {
      importId,
      reversal,
      summary: record.summary,
      by,
    })
    return {
      importId,
      deletedVisits: applied.deletedVisits,
      deletedLocations: applied.deletedLocations,
      restoredVisits: applied.restoredVisits,
      restoredLocations: applied.restoredLocations,
      keptCount: reversal.kept.length,
      kept: reversal.kept,
    }
  })
}

export async function templateBuffer(financialYearStart) {
  return withScheduleClient(async (client) => {
    const blocks = await loadBlocks(client)
    const staff = await loadStaff(client)
    return buildStandardTemplateBuffer({ blocks, staff, financialYearStart })
  })
}

export async function websiteBuffer(financialYearStart) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    return buildWebsiteExportBuffer({
      visits: schedule.visits,
      locations: schedule.locations,
      financialYearStart,
    })
  })
}

export async function reviewMatch(id, action, actor) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const match = schedule.matches.find((item) => item.id === id)
    if (!match) {
      const error = new Error('Match not found.')
      error.code = 'NOT_FOUND'
      throw error
    }
    if (action === 'confirm') {
      const others = schedule.matches.filter((item) => item.locationId === match.locationId)
      const taken = schedule.matches.find((item) => (
        item.reviewState === 'confirmed'
        && item.matchKind === 'inspection'
        && item.inspectionId
        && item.inspectionId === match.inspectionId
        && item.id !== match.id
      ))
      if (taken) {
        const error = new Error('That submitted walkabout is already confirmed against another scheduled block.')
        error.code = 'CONFLICT'
        throw error
      }
      const result = confirmProposedMatch(match, others, { by: actor })
      await saveMatch(client, result.match)
      for (const retired of result.retired) await saveMatch(client, retired)
      return { id: match.id, reviewState: result.match.reviewState }
    }
    const rejected = rejectProposedMatch(match, { by: actor })
    await saveMatch(client, rejected)
    return { id: match.id, reviewState: rejected.reviewState }
  })
}

export async function recordExternal(locationId, input, actor) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const location = schedule.locations.find((item) => item.id === locationId)
    if (!location) {
      const error = new Error('Scheduled location not found.')
      error.code = 'NOT_FOUND'
      throw error
    }
    const existing = schedule.matches.filter((match) => match.locationId === locationId)
    const confirmedInspection = existing.find((match) => match.reviewState === 'confirmed' && match.matchKind === 'inspection')
    if (confirmedInspection) {
      const error = new Error('This block already has a confirmed walkabout from the app.')
      error.code = 'CONFLICT'
      throw error
    }
    const confirmedExternal = existing.find((match) => match.reviewState === 'confirmed' && match.matchKind === 'external')
    if (confirmedExternal) {
      const revised = reviseExternalCompletion(confirmedExternal, { ...input, recordedBy: actor })
      await saveMatch(client, revised)
      return { id: confirmedExternal.id, reviewState: 'confirmed' }
    }
    const created = buildExternalCompletion({ ...input, locationId, recordedBy: actor })
    const id = await insertMatch(client, created)
    for (const match of existing.filter((item) => item.reviewState === 'proposed')) {
      await saveMatch(client, rejectProposedMatch(match, { by: actor }))
    }
    return { id, reviewState: 'confirmed' }
  })
}

export async function splitScheduledLocation(locationId, { blockIds, sameAddress = false, confirm = false, actor } = {}) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const catalogue = await loadBlocks(client)
    const location = schedule.locations.find((item) => item.id === locationId)
    const plan = planLocationSplit({
      location,
      locations: schedule.locations,
      visits: schedule.visits,
      catalogue,
      blockIds,
      sameAddress,
      createId: newScheduleId,
      by: actor,
    })
    const preview = {
      saved: false,
      unchanged: plan.unchanged,
      originalAddress: plan.originalAddress,
      originalPostcode: plan.originalPostcode,
      blocks: plan.blocks,
      dates: plan.dates,
    }
    if (!confirm || plan.unchanged) return preview
    await applyLocationSplit(client, plan, schedule.visits)
    return { ...preview, saved: true }
  })
}

export async function linkLocation(locationId, blockId, actor, { sameAddress = false } = {}) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const blocks = await loadBlocks(client)
    const location = schedule.locations.find((item) => item.id === locationId)
    if (!location) {
      const error = new Error('Scheduled location not found.')
      error.code = 'NOT_FOUND'
      throw error
    }
    const block = blocks.find((item) => item.id === blockId)
    if (!block) {
      const error = new Error('That block is not in the catalogue.')
      error.code = 'NOT_FOUND'
      throw error
    }
    const targets = [location]
    if (sameAddress) {
      for (const other of schedule.locations) {
        if (other.id === location.id || other.blockId) continue
        if (
          normText(other.address) === normText(location.address)
          && normPostcode(other.postcode) === normPostcode(location.postcode)
        ) {
          targets.push(other)
        }
      }
    }
    const eventsByVisit = new Map()
    const linked = []
    for (const target of targets) {
      let result
      try {
        result = linkLocationBlock(target, block, { by: actor })
      } catch (error) {
        if (error.code === 'UNCHANGED') continue
        throw error
      }
      await saveLocationLink(client, target.id, result.changes)
      const events = eventsByVisit.get(target.visitId) || []
      events.push(result.event)
      eventsByVisit.set(target.visitId, events)
      linked.push({ id: target.id, blockId: block.id, blockMatchMethod: 'manual' })
    }
    if (!linked.length) {
      const error = new Error('This location is already linked to that block.')
      error.code = 'UNCHANGED'
      throw error
    }
    for (const [visitId, events] of eventsByVisit) {
      const visit = schedule.visits.find((item) => item.id === visitId)
      if (!visit) continue
      await saveVisit(client, { ...visit, eventLog: [...(visit.eventLog || []), ...events] })
    }
    return { linked }
  })
}

export async function changeVisit(id, body, actor) {
  return withScheduleClient(async (client) => {
    if (!(await scheduleTablesReady(client))) tablesMissingError()
    const schedule = await loadSchedule(client)
    const visit = schedule.visits.find((item) => item.id === id)
    if (!visit) {
      const error = new Error('Visit not found.')
      error.code = 'NOT_FOUND'
      throw error
    }
    const next = body.action === 'cancel'
      ? cancelVisit(visit, { note: body.note, by: actor })
      : rearrangeVisit(visit, { scheduledDate: body.scheduledDate, note: body.note, by: actor })
    await saveVisit(client, next)
    return {
      id: next.id,
      walkaboutCode: next.walkaboutCode,
      originalScheduledDate: next.originalScheduledDate,
      scheduledDate: next.scheduledDate,
      status: next.status,
    }
  })
}
