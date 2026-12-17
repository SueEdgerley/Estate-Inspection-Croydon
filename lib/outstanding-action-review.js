/**
 * Read-only classification of outstanding Issues / Actions.
 * Evidence-only rows stay out of Needs action and Needs review.
 * This module does not write to the database.
 */

import { isOpenishActionStatus } from '@/lib/false-action-cleanup'

/** Answer text and stored notes. Callers must strip inspection_notes before sending a response. */
export const REVIEW_ANSWER_LATERAL = `
LEFT JOIN LATERAL (
  SELECT
    COALESCE(ia.answer_value, ia.answer_text, '') AS inspection_answer,
    ia.notes AS inspection_notes
  FROM inspection_answers ia
  WHERE ia.inspection_id = a.inspection_id
    AND ia.question_id = a.question_id
  LIMIT 1
) answer_review ON TRUE
`

export function reviewCommentFromStoredNotes(notes, actionComment) {
  const raw = String(notes || '')
  const marker = '__NV_JSON__V1__'
  let structured = null
  try {
    structured = raw.startsWith(marker) ? JSON.parse(raw.slice(marker.length)) : JSON.parse(raw)
  } catch {
    structured = null
  }
  const stored = structured && typeof structured === 'object' ? structured : {}
  const fromNotes = typeof stored.comment === 'string' ? stored.comment.trim() : ''
  if (fromNotes) return fromNotes
  if (!structured && raw && !raw.startsWith('{') && !raw.startsWith(marker)) return raw.trim()
  return String(actionComment || '').trim()
}

export function withReviewFields(row = {}) {
  const review_comment = reviewCommentFromStoredNotes(row.inspection_notes, row.comment)
  const { inspection_notes, ...rest } = row
  return { ...rest, review_comment }
}

const TRIVIAL_COMMENTS = new Set([
  '',
  'na',
  'n a',
  'yes',
  'no',
  'ok',
  'okay',
  'done',
  'completed',
  'complete',
  'satisfactory',
  'sat',
  'none',
  'nil',
  'y',
  'n',
  'a',
  'b',
])

const CLEANING_COMPLETED_IDS = new Set([
  'cm_canonical_external_cleaning_q1',
  'cm_canonical_external_cleaning_q2',
  'cm_canonical_external_cleaning_q3',
  'cm_canonical_external_cleaning_q4',
  'cm_canonical_external_cleaning_q5',
  'cm_canonical_external_cleaning_q6',
  'cm_canonical_internal_cleaning_q1',
  'cm_canonical_internal_cleaning_q2',
  'cm_canonical_internal_cleaning_q3',
  'cm_canonical_internal_cleaning_q4',
  'cm_canonical_internal_cleaning_q5',
  'cm_canonical_internal_cleaning_q6',
  'cm_canonical_internal_cleaning_q7',
  'cm_canonical_internal_cleaning_q8',
  'cm_canonical_internal_cleaning_q9',
  'cm_canonical_internal_cleaning_q10',
  'cm_canonical_internal_cleaning_q11',
  'cm_canonical_internal_cleaning_q13',
])

export function isTrivialReviewComment(comment) {
  const collapsed = String(comment || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  return TRIVIAL_COMMENTS.has(collapsed)
}

export function isCleaningCompletedQuestion({ questionId = '', title = '' } = {}) {
  const id = String(questionId || '')
  if (id === 'cm_canonical_internal_cleaning_q12') return false
  if (CLEANING_COMPLETED_IDS.has(id)) return true
  return /cleaning completed for/i.test(String(title || ''))
}

function isIssueQuestion({ questionId = '', title = '' } = {}) {
  if (String(questionId || '') === 'cm_canonical_internal_cleaning_q12') return true
  const text = `${title || ''} ${questionId || ''}`.toLowerCase()
  return /any repairs to report|asb to report|health and safety|fire safety|pest control|issues to report|other internal cleaning/.test(
    text
  )
}

function gradeToken(answer) {
  const raw = String(answer || '')
    .trim()
    .toLowerCase()
  if (['a', 'b', 'c', 'd', 'na'].includes(raw)) return raw.toUpperCase()
  return ''
}

function yesAnswer(answer) {
  const raw = String(answer || '')
    .trim()
    .toLowerCase()
  return raw === 'yes' || raw === 'y'
}

/**
 * Outstanding rows only. Anything else returns "other" and stays on the
 * status tabs rather than Needs action or Needs review.
 */
export function classifyOutstandingAction(row = {}) {
  if (!isOpenishActionStatus(row.status)) return 'other'
  const comment = String(row.review_comment ?? row.comment ?? '')
  const answer = String(row.inspection_answer ?? row.answer ?? '')
    .trim()
    .toLowerCase()
  const completed = isCleaningCompletedQuestion(row)
  const grade = gradeToken(answer)
  if (completed && yesAnswer(answer) && isTrivialReviewComment(comment)) return 'evidence'
  if (completed && answer === 'no') return 'needs_action'
  if (grade === 'C' || grade === 'D') return 'needs_action'
  if (isIssueQuestion(row) && !isTrivialReviewComment(comment)) return 'needs_action'
  if (!completed && !isTrivialReviewComment(comment)) return 'needs_action'
  return 'needs_review'
}

/**
 * Read-only preview for cleaning rows answered Yes with a real comment.
 * Not applied to stored status.
 */
export function previewCleaningYesComment(comment) {
  const text = String(comment || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return 'still_review'
  const notDone = /\bnot (?:yet )?(?:emptied|cut|done|cleared|completed|finished)\b/.test(text)
  const notRequired = /\bnot (?:yet )?required\b|\bnot needed(?: yet)?\b|\bno need\b/.test(text)
  const donePhrase =
    /\b(?:has been cut|been cut recently|cut recently|was cut|replaced|swept|all good|no issues?|cleaned|area clear|satisfactory|no further)\b/.test(
      text
    ) ||
    (/\bemptied\b/.test(text) && !notDone) ||
    (/\bcompleted\b/.test(text) && !notDone)
  const workPhrase =
    notDone ||
    /\b(?:needs?|overgrown|ivy|trimming|trimmed|trim|weeds?|collect|collection|full|please|reported|report|outstanding|broken|request)\b/.test(
      text
    ) ||
    (/\brequired\b/.test(text) && !notRequired)
  if (workPhrase && (donePhrase || notRequired)) return 'still_review'
  if (workPhrase) return 'work_needed'
  if (donePhrase || notRequired) return 'satisfactory'
  return 'still_review'
}

export function isCleaningYesWithComment(row = {}) {
  if (classifyOutstandingAction(row) !== 'needs_review') return false
  if (!isCleaningCompletedQuestion(row)) return false
  const answer = String(row.inspection_answer ?? row.answer ?? '')
    .trim()
    .toLowerCase()
  if (!yesAnswer(answer)) return false
  return !isTrivialReviewComment(row.review_comment ?? row.comment)
}

export function summariseOutstandingReview(rows = []) {
  const summary = {
    evidence: 0,
    needsAction: 0,
    needsReview: 0,
    commentWork: 0,
    commentSatisfactory: 0,
    commentStill: 0,
    yesWithComment: 0,
  }
  for (const row of rows) {
    const queue = classifyOutstandingAction(row)
    if (queue === 'evidence') summary.evidence += 1
    if (queue === 'needs_action') summary.needsAction += 1
    if (queue === 'needs_review') summary.needsReview += 1
    if (!isCleaningYesWithComment(row)) continue
    summary.yesWithComment += 1
    const preview = previewCleaningYesComment(row.review_comment ?? row.comment)
    if (preview === 'work_needed') summary.commentWork += 1
    else if (preview === 'satisfactory') summary.commentSatisfactory += 1
    else summary.commentStill += 1
  }
  return summary
}
