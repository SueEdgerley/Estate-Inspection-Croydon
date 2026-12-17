/**
 * Needs action / Needs review classification, caretaker photo rule, and the
 * Grounds Maintenance queue. Run:
 * node --import ./scripts/esm-alias-register.mjs --test scripts/needs-action-review.test.mjs
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyOutstandingAction,
  previewCleaningYesComment,
  summariseOutstandingReview,
} from '../lib/outstanding-action-review.js'
import {
  satisfactoryCaretakerPhotoIsEvidence,
  shouldCreateCaretakerSection2PhotoAction,
} from '../lib/caretaker-section2-photo-action.js'
import {
  groundsMaintenanceMatch,
  isCleaningService,
  matchesServiceFilter,
} from '../lib/grounds-maintenance-queue.js'
import { buildGroundsMaintenanceReportCsv } from '../lib/grounds-maintenance-report.js'

describe('caretaker satisfactory photos', () => {
  it('keeps a Yes answer with only a photo as inspection evidence', () => {
    assert.equal(satisfactoryCaretakerPhotoIsEvidence({ answer: 'Yes', comment: '' }), true)
    assert.equal(satisfactoryCaretakerPhotoIsEvidence({ answer: 'Yes', comment: 'Done' }), true)
    assert.equal(
      shouldCreateCaretakerSection2PhotoAction({ answer: 'Yes', comment: '', photoCount: 2 }),
      false
    )
  })

  it('still creates an action when the answer is No or the comment describes an issue', () => {
    assert.equal(
      shouldCreateCaretakerSection2PhotoAction({ answer: 'No', comment: '', photoCount: 1 }),
      true
    )
    assert.equal(
      shouldCreateCaretakerSection2PhotoAction({
        answer: 'Yes',
        comment: 'Grass needs cutting',
        photoCount: 1,
      }),
      true
    )
    assert.equal(
      shouldCreateCaretakerSection2PhotoAction({ answer: 'Yes', comment: 'Done', photoCount: 0 }),
      false
    )
  })
})

describe('outstanding review queues', () => {
  it('excludes a satisfactory cleaning photo from both queues', () => {
    assert.equal(
      classifyOutstandingAction({
        status: 'open',
        question_id: 'cm_canonical_external_cleaning_q1',
        title: '2. External Cleaning - Cleaning completed for ... – Grass Cutting',
        inspection_answer: 'yes',
        review_comment: '',
      }),
      'evidence'
    )
  })

  it('keeps a No cleaning answer and a commented issue in Needs action', () => {
    assert.equal(
      classifyOutstandingAction({
        status: 'open',
        question_id: 'cm_canonical_external_cleaning_q1',
        title: 'Cleaning completed for Grass Cutting',
        inspection_answer: 'no',
        review_comment: '',
      }),
      'needs_action'
    )
    assert.equal(
      classifyOutstandingAction({
        status: 'in_progress',
        question_id: 'ew_it_grounds',
        title: 'Have you inspected the grass cutting, trees, flower beds and hedges?',
        inspection_answer: 'no',
        review_comment: 'Hedges overgrown',
      }),
      'needs_action'
    )
  })

  it('leaves a Yes cleaning comment in Needs review', () => {
    assert.equal(
      classifyOutstandingAction({
        status: 'open',
        question_id: 'cm_canonical_external_cleaning_q4',
        title: 'Cleaning completed for Bins and recycling',
        inspection_answer: 'yes',
        review_comment: 'Bin full and replaced. Area swept.',
      }),
      'needs_review'
    )
  })

  it('previews Yes-with-comment cleaning text without changing the queue', () => {
    assert.equal(previewCleaningYesComment('Grass needs cutting'), 'work_needed')
    assert.equal(previewCleaningYesComment('Grass has been cut recently.'), 'satisfactory')
    assert.equal(previewCleaningYesComment('Grass cutting not required yet.'), 'satisfactory')
    assert.equal(previewCleaningYesComment('Bin not emptied yet.'), 'work_needed')
    assert.equal(previewCleaningYesComment('Bin full and replaced. Area swept.'), 'still_review')
    const summary = summariseOutstandingReview([
      {
        status: 'open',
        question_id: 'cm_canonical_external_cleaning_q1',
        title: 'Cleaning completed for Grass Cutting',
        inspection_answer: 'yes',
        review_comment: 'Grass needs cutting',
      },
    ])
    assert.equal(summary.needsReview, 1)
    assert.equal(summary.commentWork, 1)
    assert.equal(summary.needsAction, 0)
  })
})

describe('service filters and grounds queue', () => {
  it('puts caretaker cleaning in Cleaning and not in Grounds Maintenance', () => {
    const row = {
      category: 'external_cleaning',
      question_id: 'cm_canonical_external_cleaning_q1',
      title: '2. External Cleaning - Cleaning completed for ... – Grass Cutting',
    }
    assert.equal(isCleaningService(row), true)
    assert.equal(groundsMaintenanceMatch(row).include, false)
    assert.equal(matchesServiceFilter(row, 'cleaning'), true)
    assert.equal(matchesServiceFilter(row, 'grounds'), false)
  })

  it('includes both grounds categories and confident issues stored under other categories', () => {
    assert.equal(groundsMaintenanceMatch({ category: 'grounds', question_id: 'gm_s3_q1' }).include, true)
    assert.equal(
      groundsMaintenanceMatch({ category: 'grounds_maintenance', question_id: 'recTree' }).source,
      'esm'
    )
    assert.equal(
      groundsMaintenanceMatch({
        category: 'esm_photo_comment_issue',
        title: '14. Grounds Maintenance - Please confirm the overall rating for weed clearance',
      }).include,
      true
    )
    assert.equal(
      groundsMaintenanceMatch({
        category: 'estate_walkabout',
        question_id: 'ew_it_private_gardens_overgrown',
        title: 'Are the private gardens overgrown?',
      }).source,
      'estate_inspection'
    )
    assert.equal(
      groundsMaintenanceMatch({
        category: 'esm_hedge_maintenance_rating',
        title: '14. Grounds Maintenance - hedge maintenance',
      }).include,
      true
    )
  })

  it('does not treat discarded garden items as grounds, and flags free text', () => {
    assert.equal(
      groundsMaintenanceMatch({
        category: 'estate_walkabout',
        question_id: 'ew_it_discarded_items_gardens',
        title: 'discarded furniture in gardens',
      }).include,
      false
    )
    const flagged = groundsMaintenanceMatch({
      category: 'estate_walkabout',
      question_id: 'ew_chk_1',
      title: 'Walkabout — Trim shrubs',
    })
    assert.equal(flagged.include, false)
    assert.equal(flagged.confidence, 'unconfident')
  })

  it('builds a grounds report with status counts and a separate unconfident section', () => {
    const csv = buildGroundsMaintenanceReportCsv([
      { category: 'grounds', question_id: 'gm_s1_q1', title: 'Weed clearance', status: 'open', issue_number: 12, estate_name: 'Alpha', block_name: '1' },
      { category: 'grounds_maintenance', question_id: 'rec1', title: 'Hedge', status: 'in_progress', issue_number: 13, estate_name: 'Alpha', block_name: '1' },
      { category: 'grounds', question_id: 'gm_s2_q1', title: 'Shrubs', status: 'completed', issue_number: 14 },
      { category: 'grounds', question_id: 'gm_s4_q1', title: 'Paths', status: 'closed', issue_number: 15 },
      { category: 'estate_walkabout', question_id: 'ew_chk_9', title: 'Walkabout — Overgrown gardens', status: 'open', issue_number: 16 },
    ])
    assert.match(csv, /Open,1/)
    assert.match(csv, /In Progress,1/)
    assert.match(csv, /Completed,1/)
    assert.match(csv, /Closed,1/)
    assert.match(csv, /Outstanding,2/)
    assert.match(csv, /Alpha \/ 1,2/)
    assert.match(csv, /Historic records not classified confidently,1/)
    assert.match(csv, /Overgrown gardens/)
  })
})
