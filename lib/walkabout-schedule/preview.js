import { newScheduleId } from './ids.js'
import { describeSchedule } from './findings.js'
import { planScheduleImport } from './import-plan.js'
import { proposeInspectionMatches } from './match-inspections.js'
import { normText } from './normalise.js'

export function materialisePlan({ existingVisits, existingLocations, plan }) {
  const visits = existingVisits.map((visit) => ({ ...visit }))
  const locations = existingLocations.map((location) => ({ ...location }))
  for (const visit of plan.createVisits) visits.push({ ...visit })
  for (const location of plan.createLocations) locations.push({ ...location })
  for (const update of plan.updateVisits) {
    const visit = visits.find((item) => item.id === update.id)
    if (visit) Object.assign(visit, update.changes)
  }
  for (const update of plan.updateLocations) {
    const location = locations.find((item) => item.id === update.id)
    if (location) Object.assign(location, update.changes)
  }
  return { visits, locations }
}

export function assemblePreview({
  grouped,
  existingVisits = [],
  existingLocations = [],
  existingMatches = [],
  inspections = [],
  createId = (prefix) => newScheduleId(prefix),
}) {
  const plan = planScheduleImport({
    incomingVisits: grouped.visits,
    existingVisits,
    existingLocations,
    createId,
  })
  const graph = materialisePlan({ existingVisits, existingLocations, plan })
  const proposals = proposeInspectionMatches({
    locations: graph.locations,
    visits: graph.visits,
    inspections,
    existingMatches,
  })
  const described = describeSchedule(plan.resolvedVisits)
  const needsConfirmation = proposals.filter((proposal) => proposal.reviewState === 'proposed')
  return {
    kind: grouped.kind,
    counts: {
      visits: plan.resolvedVisits.length,
      visitsToCreate: plan.createVisits.length,
      visitsToUpdate: plan.updateVisits.length,
      locationsToCreate: plan.createLocations.length,
      locationsToUpdate: plan.updateLocations.length,
      vacantVisits: plan.resolvedVisits.filter((visit) => normText(visit.housingOfficerName) === 'vacant').length,
    },
    findings: {
      ...grouped.findings,
      ...described,
      warnings: plan.warnings,
    },
    proposals: {
      confirmed: proposals.filter((proposal) => proposal.reviewState === 'confirmed').length,
      needsConfirmation: needsConfirmation.length,
      rows: needsConfirmation.slice(0, 200).map((proposal) => {
        const location = graph.locations.find((item) => item.id === proposal.locationId)
        const visit = graph.visits.find((item) => item.id === location?.visitId)
        return { ...proposal, address: location?.address || '', walkaboutCode: visit?.walkaboutCode || '' }
      }),
    },
    plan,
  }
}
