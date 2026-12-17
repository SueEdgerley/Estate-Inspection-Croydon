/**
 * Caretaker external cleaning, section 2 parts 1–5.
 * A satisfactory answer with only a photo is inspection evidence.
 * A genuine issue still creates an action, and its photos stay on that action.
 */

import { normalizeYesNoAnswer } from '@/lib/issue-trigger-answer'
import { isTrivialReviewComment } from '@/lib/outstanding-action-review'

function isNotApplicable(answer) {
  const raw = String(answer || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
  return raw === 'na' || raw === 'n/a' || raw === 'n.a' || raw === 'n.a.'
}

export function satisfactoryCaretakerPhotoIsEvidence({ answer, comment } = {}) {
  const satisfactory = normalizeYesNoAnswer(answer) === 'yes' || isNotApplicable(answer)
  if (!satisfactory) return false
  return isTrivialReviewComment(comment)
}

/**
 * Whether a section 2 parts 1–5 photo should create the Estate Services action.
 * No photo means this path does not create one. A Yes or NA answer with a blank
 * or trivial comment does not create one. No, or any non-trivial comment, does.
 */
export function shouldCreateCaretakerSection2PhotoAction({ answer, comment, photoCount = 0 } = {}) {
  if (!Number(photoCount)) return false
  if (satisfactoryCaretakerPhotoIsEvidence({ answer, comment })) return false
  return true
}
