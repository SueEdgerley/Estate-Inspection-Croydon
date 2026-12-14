/**
 * Walkabout performance figures for PMG reporting.
 * Reads schedule, inspection, and action records. Does not write, and does not
 * change the calculations used by the existing inspection analytics.
 */
import { financialQuarterRange, financialYearRange, londonToday } from './financial-year.js'
import { mapIssueTheme } from '../analytics-issue-themes.js'
import { isExcludedFromAnalytics } from '../false-action-cleanup.js'
import { matchCountsAsComplete } from './match-inspections.js'
import { visitPerformance } from './performance.js'
import { normText } from './normalise.js'
import { isSubmittedInspectionRow, isWalkaboutInspectionRow, londonDateKey } from '../walkabout-draft-submission-status.js'

const IMPROVEMENT = 'Estate improvement opportunities'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function formatReportingDate(iso) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return String(iso || '')
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`
}

function confirmedNotUndertaken(visit) {
  return (visit?.eventLog || visit?.event_log || []).some((event) => {
    const action = String(event?.action || '')
    return action === 'confirmed_overdue' || action === 'confirmed_not_undertaken'
  })
}

function reportingPerformance(visit, locations, matches, today) {
  const base = visit.status === 'cancelled' ? 'cancelled' : visitPerformance(visit, locations, matches, today)
  if (base !== 'overdue') return base
  return confirmedNotUndertaken(visit) ? 'overdue' : 'unverified'
}

function countPhrase(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`
}

export function locationExplanation(summary, reportingDateLabel) {
  const scheduled = countPhrase(summary.locationsScheduled, 'location was', 'locations were')
  const due = summary.locationsDue === 1
    ? `1 is due on or before ${reportingDateLabel}`
    : `${summary.locationsDue} are due on or before ${reportingDateLabel}`
  const notYet = summary.locationsNotYetDue === 1
    ? '1 is on a walkabout that is not yet due, so it is not counted as due'
    : `${summary.locationsNotYetDue} are on walkabouts that are not yet due, so they are not counted as due`
  return `${scheduled} scheduled in this period. ${due}. ${notYet}. ${summary.locationsScheduled} = ${summary.locationsDue} + ${summary.locationsNotYetDue}.`
}

export function appliedFilterLine(filters = {}) {
  const rows = [
    ['Housing officer', filters.housingOfficer],
    ['Tenancy operational manager', filters.tenancyOperationalManager],
    ['Estate team manager', filters.estateTeamManager],
    ['Resident involvement officer', filters.rio],
    ['Estate or location', filters.place],
  ]
  return rows.map(([label, value]) => `${label}: ${String(value || '').trim() || 'All'}`).join(' · ')
}

export function performanceHeadline(summary = {}) {
  const visitsDue = (summary.scheduled || 0) - (summary.notYetDue || 0)
  const completed = summary.completed || 0
  const dueCompletionPct = visitsDue ? Math.round((completed / visitsDue) * 1000) / 10 : null
  const unverified = summary.unverified || 0
  return {
    visitsScheduled: summary.scheduled || 0,
    visitsDue,
    completed,
    partiallyCompleted: summary.partiallyCompleted || 0,
    outstanding: summary.outstanding || 0,
    overdue: summary.overdue || 0,
    cancelled: summary.cancelled || 0,
    rescheduled: summary.rescheduled || 0,
    notYetDue: summary.notYetDue || 0,
    unverified,
    completionPct: summary.completionPct ?? null,
    dueCompletionPct,
    completionHeadline: dueCompletionPct == null
      ? 'No visits are due yet, so there is no confirmed completion rate.'
      : `${completed} of ${visitsDue} visits due confirmed complete (${dueCompletionPct}%)`,
    locationsScheduled: summary.locationsScheduled || 0,
    locationsDue: summary.locationsDue || 0,
    locationsCompleted: summary.locationsCompleted || 0,
    locationsNotYetDue: summary.locationsNotYetDue || 0,
  }
}

export function completionExplanation(summary = {}) {
  const headline = performanceHeadline(summary)
  const rate = headline.dueCompletionPct == null
    ? 'There is no confirmed completion rate because no visits are due yet.'
    : `${headline.completionHeadline}. That is confirmed completed visits divided by visits due.`
  return `${rate} Visits that are not yet due stay in the scheduled total and are left out of this rate. Unverified historical visits are part of the visits due, and they are not counted as confirmed complete, so the figure may change. They are not counted as confirmed overdue.`
}

export function estatesNeedingAttention(recurring = []) {
  const byEstate = new Map()
  for (const issue of recurring) {
    const estate = String(issue.estateName || issue.address || '').trim() || 'Unnamed estate'
    const row = byEstate.get(estate) || { estate, themes: [], count: 0 }
    if (issue.theme && !row.themes.includes(issue.theme)) row.themes.push(issue.theme)
    row.count += issue.count || 0
    byEstate.set(estate, row)
  }
  return [...byEstate.values()]
    .map((row) => ({ estate: row.estate, themes: row.themes.join('; '), count: row.count }))
    .sort((a, b) => b.count - a.count || a.estate.localeCompare(b.estate))
}

export function recordsToVerify(visits = []) {
  return visits
    .filter((visit) => visit.performance === 'unverified')
    .map((visit) => ({
      walkaboutCode: visit.walkaboutCode || '',
      originalScheduledDate: visit.originalScheduledDate || '',
      housingOfficerName: visit.housingOfficerName || '',
      addresses: (visit.locations || []).map((location) => location.address).filter(Boolean).join(', '),
    }))
}

export function walkaboutIssueTheme(row) {
  const text = `${row?.title || ''} ${row?.sectionName || row?.section_name || ''} ${row?.description || ''}`
  if (/estate improvement|improvement opportunit/.test(text.toLowerCase())) return IMPROVEMENT
  return mapIssueTheme({
    category: row?.category,
    questionId: row?.questionId || row?.question_id,
    sectionName: row?.sectionName || row?.section_name,
    title: row?.title,
    templateName: row?.templateName || row?.template_name || 'Estate Walkabout',
    inspectionType: row?.inspectionType || row?.inspection_type || 'estate_walkabout',
  })
}

export function resolveReportRange({ financialYearStart, quarter, dateFrom, dateTo } = {}) {
  const from = String(dateFrom || '').trim()
  const to = String(dateTo || '').trim()
  if (from || to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      const error = new Error('Choose a start and end date, with the start on or before the end.')
      error.code = 'DATE_REQUIRED'
      throw error
    }
    return { dateFrom: from, dateTo: to, label: `${from} to ${to}`, kind: 'custom', financialYearStart: null, quarter: null }
  }
  const range = financialQuarterRange(financialYearStart, quarter)
  if (!range) {
    const error = new Error('Choose a financial year and a quarter from 1 to 4.')
    error.code = 'DATE_REQUIRED'
    throw error
  }
  return { ...range, kind: 'quarter' }
}

function inRange(iso, range) {
  return Boolean(iso) && iso >= range.dateFrom && iso <= range.dateTo
}

function blank(value) {
  const text = normText(value)
  return !text || text === 'all'
}

function samePerson(value, filter) {
  if (blank(filter)) return true
  return normText(value) === normText(filter)
}

function placeMatches(visit, locations, filter) {
  if (blank(filter)) return true
  const needle = normText(filter)
  if (normText(visit.meetingPoint).includes(needle) || normText(visit.estateName).includes(needle)) return true
  return locations.some((location) => (
    location.visitId === visit.id
    && (
      normText(location.address).includes(needle)
      || normText(location.estateName).includes(needle)
      || normText(location.postcode).includes(needle)
    )
  ))
}

function visitMatchesFilters(visit, locations, filters) {
  return samePerson(visit.housingOfficerName, filters.housingOfficer)
    && samePerson(visit.tenancyOperationalManager, filters.tenancyOperationalManager)
    && samePerson(visit.estateTeamManager, filters.estateTeamManager)
    && samePerson(visit.rioName, filters.rio)
    && placeMatches(visit, locations, filters.place)
}

function activeLocations(visit, locations) {
  return locations.filter((location) => location.visitId === visit.id && location.active !== false)
}

function confirmedMatch(location, matches) {
  return matches.find((match) => match.locationId === location.id && matchCountsAsComplete(match)) || null
}

function percent(part, whole) {
  if (!whole) return null
  return Math.round((part / whole) * 1000) / 10
}

function completionDate(action) {
  return londonDateKey(action.completedAt || action.completed_at)
    || (isDone(action.status) ? londonDateKey(action.updatedAt || action.updated_at) : '')
}

function isDone(status) {
  const value = String(status || '').toLowerCase().trim()
  return value === 'completed' || value === 'complete' || value === 'closed' || value === 'done'
}

function isDraft(inspection) {
  return String(inspection?.status || '').toLowerCase().trim() === 'draft'
}

function inspectionOnDate(inspection) {
  return londonDateKey(inspection.inspection_start_time || inspection.inspectionStartTime)
    || londonDateKey(inspection.submitted_at || inspection.submittedAt)
}

function locationKey(location) {
  return location.blockId || `${normText(location.address)}|${normText(location.postcode)}`
}

function summariseVisit(visit, locations, matches, today) {
  const rows = activeLocations(visit, locations)
  const performance = reportingPerformance(visit, locations, matches, today)
  const confirmed = rows.map((location) => ({ location, match: confirmedMatch(location, matches) }))
  return {
    id: visit.id,
    walkaboutCode: visit.walkaboutCode,
    originalScheduledDate: visit.originalScheduledDate,
    scheduledDate: visit.scheduledDate,
    rescheduled: visit.originalScheduledDate !== visit.scheduledDate,
    status: visit.status,
    performance,
    housingOfficerName: visit.housingOfficerName || '',
    tenancyOperationalManager: visit.tenancyOperationalManager || '',
    estateTeamManager: visit.estateTeamManager || '',
    rioName: visit.rioName || '',
    meetingPoint: visit.meetingPoint || '',
    locationCount: rows.length,
    confirmedCount: confirmed.filter((item) => item.match).length,
    inAppCount: confirmed.filter((item) => item.match?.matchKind === 'inspection').length,
    externalCount: confirmed.filter((item) => item.match?.matchKind === 'external').length,
    locations: rows.map((location) => {
      const match = confirmedMatch(location, matches)
      const proposed = matches.find((item) => item.locationId === location.id && item.reviewState === 'proposed')
      return {
        id: location.id,
        address: location.address,
        postcode: location.postcode || '',
        estateName: location.estateName || '',
        blockId: location.blockId || '',
        outcome: match?.matchKind === 'inspection'
          ? 'in_app'
          : match?.matchKind === 'external'
            ? 'external'
            : proposed
              ? 'needs_review'
              : 'no_record',
        inspectionId: match?.inspectionId || proposed?.inspectionId || '',
        matchId: match?.id || proposed?.id || '',
      }
    }),
  }
}

function emptySummary() {
  return {
    scheduled: 0,
    completed: 0,
    completionPct: null,
    partiallyCompleted: 0,
    outstanding: 0,
    overdue: 0,
    unverified: 0,
    cancelled: 0,
    rescheduled: 0,
    notYetDue: 0,
    locationsScheduled: 0,
    locationsDue: 0,
    locationsNotYetDue: 0,
    locationsCompleted: 0,
    blocksDue: 0,
    blocksCompleted: 0,
    unscheduledCompleted: 0,
    uncertainMatches: 0,
    inAppCompletions: 0,
    externalCompletions: 0,
    _dueBlocks: [],
    _doneBlocks: [],
    _futureBlocks: [],
  }
}

function addVisitToSummary(summary, row) {
  if (row.performance === 'cancelled') {
    summary.cancelled += 1
    return
  }
  summary.scheduled += 1
  if (row.rescheduled) summary.rescheduled += 1
  if (row.performance === 'completed') summary.completed += 1
  if (row.performance === 'partially_completed') summary.partiallyCompleted += 1
  if (row.performance === 'not_yet_due') summary.notYetDue += 1
  if (row.performance === 'unverified') summary.unverified += 1
  if (row.performance === 'overdue') {
    summary.overdue += 1
    summary.outstanding += 1
  }
  if (row.performance === 'due_today') summary.outstanding += 1
  const future = row.performance === 'not_yet_due'
  const dueLocations = future ? [] : row.locations
  summary.locationsScheduled += row.locations.length
  summary.locationsNotYetDue += future ? row.locations.length : 0
  summary.locationsDue += dueLocations.length
  summary.locationsCompleted += dueLocations.filter((location) => location.outcome === 'in_app' || location.outcome === 'external').length
  if (future) summary._futureBlocks.push(...row.locations.map(locationKey))
  summary.inAppCompletions += row.locations.filter((location) => location.outcome === 'in_app').length
  summary.externalCompletions += row.locations.filter((location) => location.outcome === 'external').length
  summary.uncertainMatches += row.locations.filter((location) => location.outcome === 'needs_review').length
  summary._dueBlocks.push(...dueLocations.map(locationKey))
  summary._doneBlocks.push(...dueLocations.filter((location) => location.outcome === 'in_app' || location.outcome === 'external').map(locationKey))
}

function finishSummary(summary) {
  summary.blocksDue = new Set(summary._dueBlocks).size
  summary.blocksNotYetDue = new Set(summary._futureBlocks).size
  summary.blocksScheduled = new Set([...summary._dueBlocks, ...summary._futureBlocks]).size
  summary.blocksCompleted = new Set(summary._doneBlocks).size
  delete summary._dueBlocks
  delete summary._doneBlocks
  delete summary._futureBlocks
  summary.completionPct = percent(summary.completed, summary.scheduled)
  return summary
}

function dedupedActions(actions) {
  const seen = new Set()
  const kept = []
  const ordered = [...(actions || [])].sort((a, b) => String(a.createdAt || a.created_at || '').localeCompare(String(b.createdAt || b.created_at || '')))
  for (const action of ordered) {
    if (action.supersededBy || action.superseded_by) continue
    if (isExcludedFromAnalytics(action.repairNotes || action.repair_notes)) continue
    const key = [
      action.inspectionId || action.inspection_id,
      action.questionId || action.question_id,
      normText(action.title),
    ].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(action)
  }
  return kept
}

function actionReport(actions, range) {
  const rows = dedupedActions(actions)
  let completedDuring = 0
  let completedAfter = 0
  let outstanding = 0
  const byTheme = new Map()
  const items = []
  for (const action of rows) {
    const theme = walkaboutIssueTheme(action)
    const done = isDone(action.status)
    const when = completionDate(action)
    if (done && (!when || when <= range.dateTo)) completedDuring += 1
    else if (done) completedAfter += 1
    else outstanding += 1
    const bucket = byTheme.get(theme) || { theme, raised: 0, completed: 0, outstanding: 0 }
    bucket.raised += 1
    if (done) bucket.completed += 1
    else bucket.outstanding += 1
    byTheme.set(theme, bucket)
    const timing = !done ? 'outstanding' : (!when || when <= range.dateTo ? 'during' : 'after')
    items.push({
      id: action.id,
      title: action.title || '',
      theme,
      status: action.status || '',
      timing,
      inspectionId: action.inspectionId || action.inspection_id || '',
      location: action.location || '',
    })
  }
  const completed = completedDuring + completedAfter
  return {
    raised: rows.length,
    completed,
    outstanding,
    completedPct: percent(completed, rows.length),
    completedDuringPeriod: completedDuring,
    completedAfterPeriod: completedAfter,
    byTheme: [...byTheme.values()].sort((a, b) => b.raised - a.raised || a.theme.localeCompare(b.theme)),
    items,
  }
}

function recurringIssues(visits, actions) {
  const inspectionTheme = new Map()
  for (const action of dedupedActions(actions)) {
    const inspectionId = action.inspectionId || action.inspection_id
    const theme = walkaboutIssueTheme(action)
    if (!inspectionTheme.has(inspectionId)) inspectionTheme.set(inspectionId, new Set())
    inspectionTheme.get(inspectionId).add(theme)
  }
  const counts = new Map()
  for (const visit of visits) {
    for (const location of visit.locations) {
      if (!location.inspectionId || location.outcome !== 'in_app') continue
      const themes = inspectionTheme.get(location.inspectionId)
      if (!themes) continue
      for (const theme of themes) {
        const key = `${locationKey(location)}|${theme}`
        const current = counts.get(key) || {
          address: location.address,
          estateName: location.estateName,
          theme,
          count: 0,
        }
        current.count += 1
        counts.set(key, current)
      }
    }
  }
  return [...counts.values()].filter((row) => row.count > 1).sort((a, b) => b.count - a.count || a.address.localeCompare(b.address))
}

function uniqueSorted(values) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

export function buildPmgReport({
  visits = [],
  locations = [],
  matches = [],
  inspections = [],
  actions = [],
  financialYearStart,
  quarter,
  dateFrom,
  dateTo,
  housingOfficer,
  tenancyOperationalManager,
  estateTeamManager,
  rio,
  place,
  today,
  commentary = '',
} = {}) {
  const reportingDay = today || londonToday()
  const range = resolveReportRange({ financialYearStart, quarter, dateFrom, dateTo })
  const filters = { housingOfficer, tenancyOperationalManager, estateTeamManager, rio, place }
  const selectedVisits = visits.filter((visit) => visitMatchesFilters(visit, locations, filters))
  const programme = []
  const movedIn = []
  for (const visit of selectedVisits) {
    const originalIn = inRange(visit.originalScheduledDate, range)
    const currentIn = inRange(visit.scheduledDate, range)
    if (originalIn) programme.push(summariseVisit(visit, locations, matches, reportingDay))
    else if (currentIn && visit.status !== 'cancelled') movedIn.push(summariseVisit(visit, locations, matches, reportingDay))
  }
  const summary = emptySummary()
  for (const row of programme) addVisitToSummary(summary, row)
  finishSummary(summary)

  const linkedInspectionIds = new Set()
  for (const visit of programme) {
    for (const location of visit.locations) {
      if (location.outcome === 'in_app' && location.inspectionId) linkedInspectionIds.add(location.inspectionId)
    }
  }
  const unscheduled = (inspections || []).filter((inspection) => {
    if (inspection.superseded_by || inspection.supersededBy || isDraft(inspection)) return false
    if (!isSubmittedInspectionRow(inspection) || !isWalkaboutInspectionRow(inspection)) return false
    if (linkedInspectionIds.has(inspection.id)) return false
    if ((matches || []).some((match) => match.inspectionId === inspection.id && match.reviewState === 'confirmed')) return false
    return inRange(inspectionOnDate(inspection), range)
  }).map((inspection) => ({
    id: inspection.id,
    date: inspectionOnDate(inspection),
    location: inspection.location_label || inspection.locationLabel || inspection.block_name || inspection.blockName || '',
    officer: inspection.inspector_name || inspection.inspectorName || '',
    status: inspection.status,
  }))
  summary.unscheduledCompleted = unscheduled.length

  const scopedInspectionIds = new Set([
    ...linkedInspectionIds,
    ...unscheduled.map((inspection) => inspection.id),
  ])
  const scopedActions = (actions || []).filter((action) => scopedInspectionIds.has(action.inspectionId || action.inspection_id))
  const themes = []
  const themeCounts = new Map()
  for (const action of dedupedActions(scopedActions)) {
    const theme = walkaboutIssueTheme(action)
    themeCounts.set(theme, (themeCounts.get(theme) || 0) + 1)
  }
  for (const [theme, count] of themeCounts) themes.push({ theme, count })
  themes.sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme))

  const yearStart = range.financialYearStart
    || (range.dateFrom.slice(5) >= '04' ? Number(range.dateFrom.slice(0, 4)) : Number(range.dateFrom.slice(0, 4)) - 1)
  const quarterComparison = [1, 2, 3, 4].map((quarterNumber) => {
    const quarterRange = financialQuarterRange(yearStart, quarterNumber)
    const rows = selectedVisits
      .filter((visit) => inRange(visit.originalScheduledDate, quarterRange))
      .map((visit) => summariseVisit(visit, locations, matches, reportingDay))
    const quarterSummary = emptySummary()
    for (const row of rows) addVisitToSummary(quarterSummary, row)
    finishSummary(quarterSummary)
    return { ...quarterRange, ...quarterSummary }
  })

  const recurring = recurringIssues(programme, scopedActions)
  return {
    range,
    today: reportingDay,
    reportingDateLabel: formatReportingDate(reportingDay),
    locationExplanation: locationExplanation(summary, formatReportingDate(reportingDay)),
    filters: {
      housingOfficer: housingOfficer || '',
      tenancyOperationalManager: tenancyOperationalManager || '',
      estateTeamManager: estateTeamManager || '',
      rio: rio || '',
      place: place || '',
    },
    filterOptions: {
      housingOfficers: uniqueSorted(visits.map((visit) => visit.housingOfficerName)),
      tenancyOperationalManagers: uniqueSorted(visits.map((visit) => visit.tenancyOperationalManager)),
      estateTeamManagers: uniqueSorted(visits.map((visit) => visit.estateTeamManager)),
      rios: uniqueSorted(visits.map((visit) => visit.rioName)),
    },
    summary,
    quarterComparison,
    themes,
    actions: actionReport(scopedActions, range),
    recurring,
    visits: programme,
    movedIn,
    unscheduled,
    commentary: String(commentary || ''),
    filterLine: appliedFilterLine({
      housingOfficer,
      tenancyOperationalManager,
      estateTeamManager,
      rio,
      place,
    }),
    headline: performanceHeadline(summary),
    completionExplanation: completionExplanation(summary),
    estatesNeedingAttention: estatesNeedingAttention(recurring),
    recordsToVerify: recordsToVerify(programme),
    notes: [
      'Each scheduled walkabout is counted once, on its original date.',
      'A rearranged visit stays in the original quarter and is also marked rescheduled.',
      'A visit moved into this period from another quarter is listed separately and is not counted again.',
      'Confirmed in-app inspections and recorded completions from outside the app are shown separately.',
      'A past walkabout with no confirmed record is unverified. That does not mean it was missed.',
      'Confirmed overdue is used only when someone has recorded that the walkabout was not carried out.',
      'Matches still awaiting review do not count as complete.',
      'Drafts, superseded inspections, and duplicate actions are excluded.',
      'A visit due today or later is not overdue.',
      'Locations on a walkabout that is not yet due are scheduled, and they are not counted as due.',
    ],
  }
}

export function previousQuarter(financialYearStart, quarter) {
  const year = Number(financialYearStart)
  const quarterNumber = Number(quarter)
  if (!Number.isInteger(year) || !Number.isInteger(quarterNumber)) return null
  if (quarterNumber > 1) return { financialYearStart: year, quarter: quarterNumber - 1 }
  return { financialYearStart: year - 1, quarter: 4 }
}

export function financialYearQuarters(financialYearStart) {
  const range = financialYearRange(financialYearStart)
  if (!range) return []
  return [1, 2, 3, 4].map((quarter) => financialQuarterRange(financialYearStart, quarter))
}
