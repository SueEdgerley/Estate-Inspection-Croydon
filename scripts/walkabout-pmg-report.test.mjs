import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildPmgReport, performanceHeadline, walkaboutIssueTheme } from '../lib/walkabout-schedule/pmg-report.js'
import { pmgPdfTablesFitPage, renderPmgPdf } from '../lib/walkabout-schedule/pmg-pdf.js'
import { mapIssueTheme } from '../lib/analytics-issue-themes.js'
import { buildManagementReport } from '../lib/analytics-management-report.js'

const TODAY = '2026-12-11'

function visit(overrides) {
  return {
    id: 'v1',
    walkaboutCode: 'WB-1',
    originalScheduledDate: '2026-10-06',
    scheduledDate: '2026-10-06',
    status: 'scheduled',
    housingOfficerName: 'Nafessah',
    tenancyOperationalManager: 'Sam',
    estateTeamManager: 'Alex',
    rioName: 'Rio',
    meetingPoint: 'Front gate',
    ...overrides,
  }
}

function location(overrides) {
  return {
    id: 'l1',
    visitId: 'v1',
    address: 'Abbey Court',
    postcode: 'CR0 1AA',
    estateName: 'Abbey',
    blockId: 'b1',
    active: true,
    ...overrides,
  }
}

function report(extra) {
  return buildPmgReport({
    financialYearStart: 2026,
    quarter: 3,
    today: TODAY,
    ...extra,
  })
}

describe('walkabout performance counts', () => {
  it('counts each scheduled walkabout once, even when it covers several blocks', () => {
    const result = report({
      visits: [visit({})],
      locations: [
        location({ id: 'l1' }),
        location({ id: 'l2', address: 'Abbey Court 2', blockId: 'b2' }),
      ],
      matches: [],
    })
    assert.equal(result.summary.scheduled, 1)
    assert.equal(result.summary.locationsScheduled, 2)
    assert.equal(result.summary.locationsDue, 2)
    assert.equal(result.summary.locationsNotYetDue, 0)
    assert.equal(result.summary.blocksDue, 2)
    assert.equal(result.summary.unverified, 1)
    assert.equal(result.summary.overdue, 0)
    assert.equal(result.summary.completed, 0)
    assert.equal(result.visits[0].performance, 'unverified')
  })

  it('keeps a rearranged visit on its original date and does not count it twice', () => {
    const result = report({
      visits: [visit({ originalScheduledDate: '2026-10-06', scheduledDate: '2026-11-02' })],
      locations: [location({})],
      matches: [],
    })
    assert.equal(result.summary.scheduled, 1)
    assert.equal(result.summary.rescheduled, 1)
    assert.equal(result.visits[0].originalScheduledDate, '2026-10-06')
    assert.equal(result.movedIn.length, 0)

    const nextQuarter = buildPmgReport({
      financialYearStart: 2026,
      quarter: 3,
      today: TODAY,
      visits: [visit({ originalScheduledDate: '2026-07-22', scheduledDate: '2026-10-20' })],
      locations: [location({})],
    })
    assert.equal(nextQuarter.summary.scheduled, 0)
    assert.equal(nextQuarter.movedIn.length, 1)
  })

  it('does not count a future visit as overdue', () => {
    const result = report({
      visits: [visit({ originalScheduledDate: '2026-12-18', scheduledDate: '2026-12-18' })],
      locations: [location({})],
    })
    assert.equal(result.summary.notYetDue, 1)
    assert.equal(result.summary.overdue, 0)
    assert.equal(result.summary.unverified, 0)
    assert.equal(result.summary.outstanding, 0)
    assert.equal(result.summary.locationsScheduled, 1)
    assert.equal(result.summary.locationsDue, 0)
    assert.equal(result.summary.locationsNotYetDue, 1)
    assert.equal(result.locationExplanation.includes('1 = 0 + 1'), true)
  })

  it('separates confirmed in-app completions from recorded external completions', () => {
    const result = report({
      visits: [visit({}), visit({ id: 'v2', walkaboutCode: 'WB-2', originalScheduledDate: '2026-10-08', scheduledDate: '2026-10-08' })],
      locations: [location({}), location({ id: 'l2', visitId: 'v2', blockId: 'b2' })],
      matches: [
        { id: 'm1', locationId: 'l1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1', evidenceNote: '', completedOn: '' },
        { id: 'm2', locationId: 'l2', reviewState: 'confirmed', matchKind: 'external', inspectionId: '', evidenceNote: 'Paper register', completedOn: '2026-10-08' },
      ],
    })
    assert.equal(result.summary.completed, 2)
    assert.equal(result.summary.completionPct, 100)
    assert.equal(result.summary.inAppCompletions, 1)
    assert.equal(result.summary.externalCompletions, 1)
  })

  it('does not treat a missing record or an unconfirmed match as a confirmed failure', () => {
    const result = report({
      visits: [visit({})],
      locations: [location({}), location({ id: 'l2', blockId: 'b2' })],
      matches: [
        { id: 'm1', locationId: 'l2', reviewState: 'proposed', matchKind: 'inspection', inspectionId: 'insp-9' },
      ],
    })
    assert.equal(result.summary.completed, 0)
    assert.equal(result.summary.uncertainMatches, 1)
    assert.equal(result.visits[0].locations.find((location) => location.id === 'l1').outcome, 'no_record')
    assert.equal(result.visits[0].locations.find((location) => location.id === 'l2').outcome, 'needs_review')
    assert.equal(result.summary.unverified, 1)
    assert.equal(result.summary.overdue, 0)
    assert.equal(result.visits[0].performance, 'unverified')
  })

  it('counts a past walkabout as confirmed overdue only after that has been recorded', () => {
    const missing = report({
      visits: [visit({})],
      locations: [location({})],
    })
    const confirmed = report({
      visits: [visit({ eventLog: [{ action: 'confirmed_overdue' }] })],
      locations: [location({})],
    })
    assert.equal(missing.summary.unverified, 1)
    assert.equal(missing.summary.overdue, 0)
    assert.equal(confirmed.summary.unverified, 0)
    assert.equal(confirmed.summary.overdue, 1)
    assert.equal(confirmed.summary.outstanding, 1)
  })

  it('counts a partial walkabout once and keeps cancelled visits out of the completion rate', () => {
    const result = report({
      visits: [
        visit({}),
        visit({ id: 'v2', walkaboutCode: 'WB-2', status: 'cancelled', originalScheduledDate: '2026-10-09', scheduledDate: '2026-10-09' }),
      ],
      locations: [location({}), location({ id: 'l2', visitId: 'v1', blockId: 'b2' })],
      matches: [
        { id: 'm1', locationId: 'l1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1' },
      ],
    })
    assert.equal(result.summary.scheduled, 1)
    assert.equal(result.summary.partiallyCompleted, 1)
    assert.equal(result.summary.cancelled, 1)
    assert.equal(result.summary.completionPct, 0)
  })

  it('counts an additional submitted walkabout that was not on the schedule', () => {
    const result = report({
      visits: [],
      inspections: [
        { id: 'insp-extra', status: 'submitted', type: 'estate_walkabout', submitted_at: '2026-11-02T10:00:00Z', location_label: 'Extra Court', inspector_name: 'Nafessah' },
        { id: 'insp-draft', status: 'draft', type: 'estate_walkabout', location_label: 'Draft Court' },
        { id: 'insp-old', status: 'submitted', type: 'estate_walkabout', submitted_at: '2026-11-03T10:00:00Z', superseded_by: 'insp-extra' },
      ],
    })
    assert.equal(result.summary.unscheduledCompleted, 1)
    assert.equal(result.unscheduled[0].id, 'insp-extra')
  })

  it('filters by officer and place without dropping the original date', () => {
    const result = report({
      housingOfficer: 'Nafessah',
      place: 'Abbey',
      visits: [
        visit({}),
        visit({ id: 'v2', walkaboutCode: 'WB-2', housingOfficerName: 'Other', originalScheduledDate: '2026-10-07', scheduledDate: '2026-10-07' }),
      ],
      locations: [
        location({}),
        location({ id: 'l2', visitId: 'v2', address: 'Other House', blockId: 'b9' }),
      ],
    })
    assert.equal(result.summary.scheduled, 1)
    assert.equal(result.visits[0].walkaboutCode, 'WB-1')
  })
})

describe('actions and themes', () => {
  it('separates actions completed in the quarter from actions completed later', () => {
    const result = report({
      visits: [visit({})],
      locations: [location({})],
      matches: [
        { id: 'm1', locationId: 'l1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1' },
      ],
      actions: [
        { id: 'a1', inspectionId: 'insp-1', questionId: 'ew_it_grounds', title: 'Grass', category: 'estate_walkabout', status: 'completed', completedAt: '2026-10-20T12:00:00Z', createdAt: '2026-10-06T12:00:00Z' },
        { id: 'a2', inspectionId: 'insp-1', questionId: 'ew_it_parking', title: 'Parking', category: 'estate_walkabout', status: 'completed', completedAt: '2027-01-04T12:00:00Z', createdAt: '2026-10-06T12:00:00Z' },
        { id: 'a3', inspectionId: 'insp-1', questionId: 'ew_it_cleaning', title: 'Lobby', category: 'estate_walkabout', status: 'open', createdAt: '2026-10-07T12:00:00Z' },
        { id: 'a4', inspectionId: 'insp-1', questionId: 'ew_it_cleaning', title: 'Duplicate', category: 'estate_walkabout', status: 'open', supersededBy: 'a1', createdAt: '2026-10-08T12:00:00Z' },
        { id: 'a5', inspectionId: 'insp-1', questionId: 'ew_it_cleaning', title: 'Void', category: 'estate_walkabout', status: 'open', repairNotes: '[FALSE_AUTO_ACTION]', createdAt: '2026-10-08T12:00:00Z' },
      ],
    })
    assert.equal(result.actions.raised, 3)
    assert.equal(result.actions.completedDuringPeriod, 1)
    assert.equal(result.actions.completedAfterPeriod, 1)
    assert.equal(result.actions.outstanding, 1)
    assert.equal(result.actions.completedPct, 66.7)
    assert.ok(result.themes.some((theme) => theme.theme === 'Grounds Maintenance'))
  })

  it('uses the existing theme mapping for walkabout questions', () => {
    const row = { questionId: 'ew_it_bulk_refuse_removal', title: 'Bulk refuse', category: 'estate_walkabout' }
    assert.equal(walkaboutIssueTheme(row), mapIssueTheme({ ...row, templateName: 'Estate Walkabout', inspectionType: 'estate_walkabout' }))
    assert.equal(walkaboutIssueTheme({ title: 'Estate improvement opportunity by the hall', category: 'estate_walkabout' }), 'Estate improvement opportunities')
  })

  it('does not change the existing management report figures', () => {
    const management = buildManagementReport({
      period: { preset: 'quarter', dateFrom: '2026-10-01', dateTo: '2026-12-31' },
      inspectionsCompleted: 12,
      blocksInspected: 9,
    })
    assert.equal(management.inspectionsCompleted, 12)
    assert.equal(management.blocksInspected, 9)
    assert.equal(management.source, 'analytics.management')
  })
})

describe('pdf report figures', () => {
  it('uses the same visit and location totals as the dashboard summary', () => {
    const result = report({
      housingOfficer: 'Nafessah',
      visits: [
        visit({}),
        visit({ id: 'v2', walkaboutCode: 'WB-2', housingOfficerName: 'Other', originalScheduledDate: '2026-10-08', scheduledDate: '2026-10-08' }),
        visit({ id: 'v3', walkaboutCode: 'WB-3', originalScheduledDate: '2026-12-20', scheduledDate: '2026-12-20' }),
        visit({ id: 'v4', walkaboutCode: 'WB-4', status: 'cancelled', originalScheduledDate: '2026-10-12', scheduledDate: '2026-10-12' }),
      ],
      locations: [
        location({}),
        location({ id: 'l2', visitId: 'v1', address: 'Abbey Court 2', blockId: 'b2' }),
        location({ id: 'l3', visitId: 'v2', address: 'Other House', blockId: 'b3' }),
        location({ id: 'l4', visitId: 'v3', address: 'Future House', blockId: 'b4' }),
      ],
      matches: [
        { id: 'm1', locationId: 'l1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'insp-1' },
      ],
    })
    const headline = performanceHeadline(result.summary)
    assert.deepEqual(result.headline, headline)
    assert.equal(headline.visitsScheduled, result.summary.scheduled)
    assert.equal(headline.completed, result.summary.completed)
    assert.equal(headline.partiallyCompleted, result.summary.partiallyCompleted)
    assert.equal(headline.outstanding, result.summary.outstanding)
    assert.equal(headline.overdue, result.summary.overdue)
    assert.equal(headline.cancelled, result.summary.cancelled)
    assert.equal(headline.rescheduled, result.summary.rescheduled)
    assert.equal(headline.visitsDue, headline.completed + headline.partiallyCompleted + headline.outstanding + headline.unverified)
    assert.equal(headline.visitsScheduled, headline.visitsDue + headline.notYetDue)
    assert.equal(headline.locationsScheduled, result.summary.locationsScheduled)
    assert.equal(headline.locationsScheduled, headline.locationsDue + headline.locationsNotYetDue)
    assert.equal(result.summary.scheduled, 2)
    assert.equal(result.headline.dueCompletionPct, 0)
    assert.equal(result.headline.completionHeadline, '0 of 1 visits due confirmed complete (0%)')
    const sample = report({
      visits: [
        visit({ id: 'done-a' }),
        visit({ id: 'done-b', originalScheduledDate: '2026-10-08', scheduledDate: '2026-10-08' }),
        visit({ id: 'partial', originalScheduledDate: '2026-10-14', scheduledDate: '2026-10-14' }),
        visit({ id: 'missing-a', originalScheduledDate: '2026-10-20', scheduledDate: '2026-10-20' }),
        visit({ id: 'missing-b', originalScheduledDate: '2026-11-18', scheduledDate: '2026-11-18' }),
        visit({ id: 'future', originalScheduledDate: '2026-12-16', scheduledDate: '2026-12-16' }),
        visit({ id: 'cancelled', status: 'cancelled', originalScheduledDate: '2026-11-04', scheduledDate: '2026-11-04' }),
      ],
      locations: [
        location({ id: 'la', visitId: 'done-a' }),
        location({ id: 'lb', visitId: 'done-b' }),
        location({ id: 'lp1', visitId: 'partial' }),
        location({ id: 'lp2', visitId: 'partial', blockId: 'b2' }),
        location({ id: 'lm1', visitId: 'missing-a' }),
        location({ id: 'lm2', visitId: 'missing-b' }),
        location({ id: 'lf', visitId: 'future' }),
      ],
      matches: [
        { id: 'ma', locationId: 'la', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'ia' },
        { id: 'mb', locationId: 'lb', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'ib' },
        { id: 'mp', locationId: 'lp1', reviewState: 'confirmed', matchKind: 'inspection', inspectionId: 'ip' },
      ],
    })
    assert.equal(sample.summary.scheduled, 6)
    assert.equal(sample.summary.notYetDue, 1)
    assert.equal(sample.headline.visitsDue, 5)
    assert.equal(sample.headline.completed, 2)
    assert.equal(sample.headline.unverified, 2)
    assert.equal(sample.headline.dueCompletionPct, 40)
    assert.equal(sample.headline.completionHeadline, '2 of 5 visits due confirmed complete (40%)')
    assert.equal(sample.summary.completionPct, 33.3)
    assert.match(result.completionExplanation, /confirmed completed visits divided by visits due/)
    assert.match(result.completionExplanation, /not yet due stay in the scheduled total and are left out of this rate/)
    assert.match(result.filterLine, /Housing officer: Nafessah/)
    assert.equal(result.recordsToVerify.length, result.summary.unverified)
  })

  it('keeps PDFKit and its font metrics with the walkabout PDF route', () => {
    const config = fs.readFileSync(new URL('../next.config.js', import.meta.url), 'utf8')
    assert.match(config, /serverComponentsExternalPackages: \['sharp', 'pdfkit'\]/)
    assert.match(config, /node_modules\/pdfkit\/js\/data/)
  })

  it('fits the breakdown tables on an A4 page and keeps the detail off the cover', async () => {
    assert.equal(pmgPdfTablesFitPage(), true)
    const result = report({
      visits: [visit({}), visit({ id: 'v2', walkaboutCode: 'WB-2', originalScheduledDate: '2026-12-20', scheduledDate: '2026-12-20' })],
      locations: [location({})],
      commentary: 'Delivery was affected by records still to verify. The next step is to confirm those matches.',
    })
    const pdf = await renderPmgPdf(result)
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
    assert.match(pdf.toString('latin1'), /595\.28 841\.89/)
    const pages = pdf.toString('latin1').match(/\/Type \/Page[^s]/g)
    assert.ok(pages.length >= 2)
  })
})

describe('custom dates', () => {
  it('uses a custom range when both dates are present', () => {
    const result = buildPmgReport({
      dateFrom: '2026-10-01',
      dateTo: '2026-10-31',
      today: TODAY,
      visits: [
        visit({ originalScheduledDate: '2026-10-06', scheduledDate: '2026-10-06' }),
        visit({ id: 'v2', walkaboutCode: 'WB-2', originalScheduledDate: '2026-11-02', scheduledDate: '2026-11-02' }),
      ],
      locations: [location({}), location({ id: 'l2', visitId: 'v2' })],
    })
    assert.equal(result.range.kind, 'custom')
    assert.equal(result.summary.scheduled, 1)
  })
})
