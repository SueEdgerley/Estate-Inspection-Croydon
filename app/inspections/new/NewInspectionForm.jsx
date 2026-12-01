'use client'

import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useUser } from '@clerk/nextjs'
import Link from 'next/link'
import YesNoNaButtons from '@/app/components/questions/YesNoNaButtons'
import PhotoUploadControl from '@/app/components/questions/PhotoUploadControl'
import BestPracticeGuideButton from '@/app/components/BestPracticeGuideButton'
import { capActionPhotoUrls, MAX_ACTION_PHOTOS } from '@/lib/action-photos'
import {
  NV_Q24_AIRTABLE_ROWS_188_192,
  applyNeighbourhoodVoicePatchesToList,
  getNvQuestionStepLabel,
  isEstateFeedbackSection,
  isNeighbourhoodVoiceQuestionRenderable,
} from '@/lib/neighbourhood-voice-template-patch'
import { NV_TEXTAREA_SURFACE } from '@/lib/nv-resident-field-surfaces'
import { getGradeButtonStyle } from '@/lib/grading-button-styles'
import { isCaretakerTemplate } from '@/lib/caretaker-template'
import { caretakerRowDisplayLabel, indexToCaretakerRowLetter } from '@/lib/caretaker-yesno-display'
import {
  usesStandardInspectionFormUI,
  questionIsStandardInspectionConditionRow,
  questionIsStandardInspectionIssueRow,
  isEstateInspectionFormTemplate,
  isEstateInspectionFormV2Template,
} from '@/lib/standard-inspection-form'
import {
  getEsmQuestionRole,
  isEsmInspectionFormTemplate,
} from '@/lib/esm-inspection-form'
import { isGroundsMaintenanceTemplate } from '@/lib/grounds-maintenance-template'
import {
  buildEstateInspectionChecklistQuestionIndexMap,
  isEstateInspectionInstructionalQuestion,
} from '@/lib/estate-standard-inspection-template-patch'
import { applyTemplateDisplayPatches } from '@/lib/caretaker-fire-template-patch'
import { getSectionsWithOrderedQuestions } from '@/lib/inspection-template-render-sections'
import { buildEstateInspectionFormSections } from '@/lib/estate-inspection-form-sections'
import {
  isEstateWalkaboutTemplate,
  ESTATE_WALKABOUT_TEMPLATE_ID,
} from '@/lib/estate-walkabout-template'
import LocationBlockSelector from '@/app/components/LocationBlockSelector'
import { FIRE_SAFETY_RECIPIENT_EMAIL } from '@/lib/fire-safety-recipient'
import { retiredBlockResumeNotice } from '@/lib/inspection-form-locations'
import EstateWalkaboutNewInspectionForm from '@/app/components/estate-walkabout/EstateWalkaboutNewInspectionForm'
import InspectionTemplateVersionDebugPanel from '@/app/components/debug/InspectionTemplateVersionDebugPanel'
import { summarizeTemplateSnapshotForDebug, logInspectionTemplateDebug } from '@/lib/template-version-debug'
import CaretakerRoutingBundle from '@/app/components/questions/CaretakerRoutingBundle'
import WizardInspectionQuestion from '@/app/components/wizard/InspectionQuestion'
import IssuesReportSection from '@/app/components/wizard/IssuesReportSection'
import SignOffSection from '@/app/components/wizard/SignOffSection'
import { buildInspectionFormNvTokens } from '@/lib/inspection-form-ui'
import {
  createOfflineDraftId,
  draftHasOfficerProgress,
  formatDraftLastSaved,
  hasInspectionDraftContent,
  readOfflineInspectionDrafts,
  rememberActiveOfflineDraftId,
  removeOfflineInspectionDraft,
  upsertOfflineInspectionDraft,
  OFFLINE_DRAFT_STORAGE_FULL_MESSAGE,
} from '@/lib/offline-inspection-drafts'
import { isWalkaboutOfflineDraft } from '@/lib/walkabout-draft-restore'
import OfflineInspectionStatusPanel from '@/app/components/OfflineInspectionStatusPanel'
import {
  clearInspectionResumeDraft,
  formatResumeDraftSavedAt,
  readInspectionResumeDraft,
  resumeDraftHasMeaningfulContent,
  writeInspectionResumeDraft,
} from '@/lib/inspection-resume-draft'
import ResumeInspectionDraftModal from '@/app/components/ResumeInspectionDraftModal'
import {
  omitEmbeddedPhotoDataFromSubmitBody,
  submitBodyHasPendingPhotos,
  uploadPendingPhotosInSubmitBody,
} from '@/lib/offline-photo-upload'
import { mergeInspectionAnswerExtras } from '@/lib/inspection-answer-extras'
import {
  flushInspectionDraftPayloadToLocalStorage,
  mergeAnswerExtrasPatch,
  mergeAnswerQuestionPhotoUrls,
} from '@/lib/inspection-draft-immediate-flush'
import {
  cancelledStaleDraftWrite,
  deleteDeviceInspectionDraft,
  nextDraftAutosaveHold,
} from '@/lib/delete-device-inspection-draft'
import {
  isBrowserOnline,
  readCachedTemplatesPayload,
  safeFetch,
  writeCachedTemplatesPayload,
} from '@/lib/offline-browser'
import {
  formatInspectionSaveFailureMessage,
  FORM_NOT_PERMITTED_MESSAGE,
} from '@/lib/inspection-permission-messages'
import { packNvWizardExtras } from '@/lib/nv-notes-pack'
import {
  esmAbandonedVehicleReferralFieldErrors,
  reportingOfficerDisplayName,
} from '@/lib/esm-abandoned-vehicle-referral'
import { loadIssueRecipientPeople } from '@/lib/issue-recipient-people'
import CaretakerInspectionModeSelector from '@/app/components/caretaker/CaretakerInspectionModeSelector'
import {
  CARETAKER_INSPECTION_MODE_FULL,
  CARETAKER_INSPECTION_MODE_SPECIFIC,
  caretakerQuestionInScope,
  caretakerSpecificTaskSelectionIdFromScope,
  encodeCaretakerScopeInDescription,
  getCaretakerSectionOptions,
  parseCaretakerScopeFromDescription,
  resolveCaretakerSpecificTaskSelection,
} from '@/lib/caretaker-specific-task-inspection'

/** Same NV tokens as the inspection wizard — single source in `buildInspectionFormNvTokens`. */
const NV_INLINE = buildInspectionFormNvTokens()

const COMMENT_TEXTAREA_SURFACE = {
  backgroundColor: '#F5F0E6',
  color: '#111827',
  colorScheme: 'light',
  borderColor: '#d1d5db',
  boxSizing: 'border-box',
  maxWidth: '100%',
  minWidth: 0,
}

const ESM_ABANDONED_VEHICLE_AUTHORISATION_STATEMENT =
  'I hereby give authorisation to AVS for the removal of the following vehicle(s) from this estate/block. I confirm that the vehicle details recorded below are accurate to the best of my knowledge.'

function shouldShowQuestion(question, answers) {
  if (!question.depends_on_question_id) return true
  const depAnswer = answers[question.depends_on_question_id]
  if (depAnswer === undefined || depAnswer === null) return false
  const showWhen = question.show_when_value
  if (typeof showWhen === 'boolean') return depAnswer === showWhen
  if (typeof showWhen === 'string') return String(depAnswer).toLowerCase() === showWhen.toLowerCase()
  return depAnswer === showWhen
}

function normalizeYesNoNaValue(val) {
  if (val == null) return ''
  const s = String(val).toLowerCase().trim()
  if (s === 'yes' || val === true) return 'Yes'
  if (s === 'no' || val === false) return 'No'
  if (s === 'na') return 'NA'
  if (['yes', 'no', 'na'].includes(s)) return s.charAt(0).toUpperCase() + s.slice(1)
  return ''
}

function normalizeDraftContextValue(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function getDraftTemplateId(draft) {
  const payload = draft?.payload || {}
  return payload.submitBody?.template_id || payload.templateId || ''
}

function getDraftBlockId(draft) {
  const payload = draft?.payload || {}
  return String(payload.submitBody?.gm_site_id || payload.submitBody?.block_id || payload.blockId || '').trim()
}

function getDraftLocationLabel(draft) {
  const payload = draft?.payload || {}
  return String(
    payload.locationLabel ||
      payload.submitBody?.location ||
      payload.location ||
      ''
  ).trim()
}

function caretakerDraftMatchesContext(draft, { templateId, blockId, locationLabel }) {
  const draftTemplateId = getDraftTemplateId(draft)
  if (templateId && draftTemplateId !== templateId) return false

  const currentBlockId = String(blockId || '').trim()
  const draftBlockId = getDraftBlockId(draft)
  const currentLocation = normalizeDraftContextValue(locationLabel)
  const draftLocation = normalizeDraftContextValue(getDraftLocationLabel(draft))

  if (currentBlockId) {
    if (draftBlockId) return draftBlockId === currentBlockId
    return Boolean(currentLocation && draftLocation && draftLocation === currentLocation)
  }

  if (currentLocation) {
    if (!draftLocation) return false
    return draftLocation === currentLocation
  }

  return true
}

function sortDraftsByMostRecent(a, b) {
  const aTime = new Date(a?.updatedAt || a?.createdAt || 0).getTime() || 0
  const bTime = new Date(b?.updatedAt || b?.createdAt || 0).getTime() || 0
  return bTime - aTime
}

function showRecipientForAnswer(requiredWhen, answerValue) {
  const normalized = normalizeYesNoNaValue(answerValue)
  return (
    requiredWhen === 'always' ||
    (requiredWhen === 'on_yes' && normalized === 'Yes') ||
    (requiredWhen === 'on_no' && normalized === 'No')
  )
}

function parsePhotoAnswer(raw) {
  if (raw == null || raw === '') return []
  if (Array.isArray(raw)) return raw.filter((u) => typeof u === 'string' && u)
  const s = String(raw).trim()
  try {
    const parsed = JSON.parse(s)
    if (Array.isArray(parsed)) return parsed.filter((u) => typeof u === 'string' && u)
  } catch {
    // fall through
  }
  return s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []
}

function stringifyPhotos(urls) {
  const arr = Array.isArray(urls) ? urls.filter((u) => typeof u === 'string' && u) : []
  return arr.length ? JSON.stringify(arr) : ''
}

function toDatetimeLocalValue(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function datetimeLocalToIso(value) {
  if (!value) return undefined
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

function getInspectionDurationLabel(startValue, endValue) {
  const start = startValue ? new Date(startValue) : null
  const end = endValue ? new Date(endValue) : new Date()
  if (!start || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return ''
  const totalMinutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

// Match Airtable "Question Type" values that mean Yes/No/NA (e.g. "yes_no", "yes_no,photo", "yesno", "Yes/No")
function normalizeQuestionType(v) {
  if (v == null || v === '') return 'text'
  const raw = String(v).toLowerCase().trim()
  if (raw.includes('yes_no')) return 'yes_no'
  if (/yes\s*[\/\-]?\s*no|yesno|yes\s+no/.test(raw)) return 'yes_no'
  if (raw.includes('yes') && raw.includes('no')) return 'yes_no'
  const s = raw.replace(/[\s\-/]+/g, '_').replace(/_+$/g, '') || 'text'
  return s === 'yesno' ? 'yes_no' : s
}

/** Airtable Question Order / sort_order / order when present; else visible position within the section. */
function estateAirtableQuestionDisplayNumber(question, oneBasedSequentialInSection) {
  const n = Number(question?.sort_order ?? question?.order ?? question?.question_order ?? 0)
  if (Number.isFinite(n) && n > 0) return n
  return oneBasedSequentialInSection
}

function estateAirtableSectionDisplayNumber(section, oneBasedIndexInTemplate) {
  const n = Number(section?.esm_display_number ?? section?.esm_display_order ?? section?.sort_order ?? section?.section_order ?? section?.order ?? 0)
  if (Number.isFinite(n) && n > 0) return n
  return oneBasedIndexInTemplate
}

/** Strip a leading "1. " / "2) " so we do not duplicate the computed section number. */
function stripLeadingOrderedNumber(s) {
  return String(s || '')
    .replace(/^\s*\d+[\.)]?\s*/, '')
    .trim()
}

/** Estate: show photo upload only when Airtable marks the question (checkbox, type, or photo-required-when). */
function estateShowsPhotoFromAirtable(question, eq) {
  const e = eq && typeof eq === 'object' ? eq : question
  if (e?.nv_graded_require_comment_photo) return true
  if (question?.include_photo || e?.include_photo) return true
  if (question?.type_includes_photo) return true
  const pw = question?.photo_required_when ?? e?.photo_required_when
  if (pw === 'always' || pw === 'on_no' || pw === 'on_yes') return true
  if (question?.require_photo_on_no) return true
  return false
}

function getQuestionType(question) {
  if (question.caretaker_routing_bundle) return 'caretaker_routing_bundle'
  if (question.nv_render_kind) return question.nv_render_kind
  const raw = question.question_type
  const rs = String(raw || '').toLowerCase()
  if (rs.includes('grad')) return 'graded'
  const hasYesNoBehavior =
    (question.comment_required_when === 'on_no' ||
      question.photo_required_when === 'on_no' ||
      question.comment_required_when === 'on_yes' ||

      question.photo_required_when === 'on_yes') &&
    !raw
  return normalizeQuestionType(raw || (hasYesNoBehavior ? 'yes_no' : 'text'))
}

function normalizeQuestionTextForMatch(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isEsmLightFittingsCleanlinessQuestion(question) {
  const text = normalizeQuestionTextForMatch(question?.question_text || question?.label)
  return text === 'please confirm the overall rating for cleanliness of light fittings and working condition'
}

function isEsmLightsWorkingConditionQuestion(question) {
  const text = normalizeQuestionTextForMatch(question?.question_text || question?.label)
  return text === 'please confirm the working condition of the lights'
}
function isEsmDuplicateFollowUpRow(question, section) {
  const sectionText = normalizeQuestionTextForMatch(`${section?.title || ''} ${section?.name || ''}`)
  const inPatchedIssueSection =
    sectionText.includes('health and safety') ||
    sectionText.includes('fire safety') ||
    sectionText.includes('grounds maintenance')
  if (!inPatchedIssueSection) return false
  const isEsmSection11Or13 = sectionText.includes('health and safety') || sectionText.includes('fire safety')

  const rowText = normalizeQuestionTextForMatch(
    [
      question?.question_text,
      question?.label,
      question?.helper_text,
      question?.instructions,
      question?.question_key,
    ].filter(Boolean).join(' ')
  )
  const typeText = normalizeQuestionTextForMatch(`${question?.question_type || ''} ${question?.question_type_raw || ''} ${question?.answer_mode || ''}`)
  const expectedIssueQuestion =
    rowText.includes('are there any health and safety issues') ||
    rowText.includes('are there any fire safety issues') ||
    rowText.includes('overall rating')

  return (
    !expectedIssueQuestion &&
    (rowText.includes('provide a photo') ||
      rowText.includes('add photo') ||
      rowText.includes('photo upload') ||
      rowText === 'comment' ||
      rowText === 'comments' ||
      (isEsmSection11Or13 && rowText.includes('add comment')) ||
      (isEsmSection11Or13 && rowText.includes('comments')) ||
      rowText.includes('who does this need') ||
      typeText.includes('photo') ||
      typeText.includes('upload'))
  )
}

function isEsmDuplicateIssueQuestion(question, section, seenIssueKeys) {
  const sectionText = normalizeQuestionTextForMatch(`${section?.title || ''} ${section?.name || ''}`)
  const inPatchedIssueSection =
    sectionText.includes('health and safety') ||
    sectionText.includes('fire safety') ||
    sectionText.includes('grounds maintenance')
  if (!inPatchedIssueSection) return false

  if (!isEsmYesNoIssueQuestionByText(question)) return false

  const rowText = normalizeQuestionTextForMatch(
    [
      question?.question_text,
      question?.label,
      question?.helper_text,
      question?.instructions,
      question?.question_key,
    ].filter(Boolean).join(' ')
  )

  // For ESM sections 11 (Health and Safety) and 13 (Fire Safety), treat them as the same section
  // for duplicate detection purposes, since Q11 and Q13 are the same question
  const sectionDisplayNumber = section?.esm_display_number ??
    section?.esm_display_order ??
    section?.sort_order ??
    section?.section_order ??
    section?.order ??
    0
  const normalizedSectionText = (sectionDisplayNumber === 11 || sectionDisplayNumber === 13)
    ? 'health_and_fire_safety_combined'
    : sectionText

  const key = `${normalizedSectionText}::${rowText}`
  if (seenIssueKeys.has(key)) return true
  seenIssueKeys.add(key)
  return false
}

function isEsmYesNoIssueQuestionByText(question) {
  const text = normalizeQuestionTextForMatch(
    [
      question?.question_text,
      question?.label,
      question?.question_key,
    ].filter(Boolean).join(' ')
  )
  return (
    text.includes('are there any health and safety issues') ||
    text.includes('are there any fire safety issues') ||
    text.includes('are there any grounds maintenance issues') ||
    (text.includes('are there any') && text.includes('issues'))
  )
}

function isEsmLiftQuestion(question) {
  const text = normalizeQuestionTextForMatch([
    question?.question_text,
    question?.label,
    question?.resident_wording,
    question?.instructions,
    question?.helper_text,
  ].filter(Boolean).join(' '))
  return /\blifts?\b/.test(text)
}

/** Estate/ESM body row: force graded control path for known display-only overrides. */
function estateEffectiveQuestionForRendering(question, estateInspectionForm, estateChecklistIndex, esmInspectionForm = false) {
  if (!estateInspectionForm && !esmInspectionForm) return question
  const t = getQuestionType(question)
  if (isEsmLightsWorkingConditionQuestion(question)) {
    return {
      ...question,
      question_type: 'graded',
      answer_mode: 'graded',
      grading_options: ['Good', 'Fair', 'Poor'],
      grading_scheme_name: null,
    }
  }
  if (estateChecklistIndex == null) return question
  if (t === 'graded' || t === 'nv_standard') {
    return question
  }
  return {
    ...question,
    question_type: 'graded',
    answer_mode: 'graded',
    grading_options:
      Array.isArray(question.grading_options) && question.grading_options.length
        ? question.grading_options
        : ['A', 'B', 'C', 'D', 'NA'],
    grading_scheme_name: question.grading_scheme_name || 'Croydon NV Grading – Final',
    include_photo: question.include_photo,
    type_includes_photo: question.type_includes_photo,
    photo_required_when: question.photo_required_when,
    require_photo_on_no: question.require_photo_on_no,
  }
}

function EstateQuestionInstructionBlock({ question }) {
  const text = [question.instructions, question.helper_text].filter((x) => x && String(x).trim()).join('\n\n')
  if (!text) return null
  return (
    <p
      style={{
        marginTop: '0.25rem',
        marginBottom: '0.75rem',
        fontSize: '0.875rem',
        color: '#6b7280',
        whiteSpace: 'pre-wrap',
        lineHeight: 1.5,
      }}
    >
      {text}
    </p>
  )
}

const CARETAKER_YN_COLORS = {
  Yes: { border: '#15803d', bg: '#dcfce7', selectedBg: '#16a34a', text: '#14532d' },
  No: { border: '#b91c1c', bg: '#fee2e2', selectedBg: '#dc2626', text: '#7f1d1d' },
  NA: { border: '#64748b', bg: '#f1f5f9', selectedBg: '#64748b', text: '#334155' },
}

function hasQuestionPhotos(extras) {
  return Array.isArray(extras?.photo_urls) && extras.photo_urls.some((u) => typeof u === 'string' && u.trim())
}

function storeSubmitWarningForInspection(inspectionId, warning) {
  if (!inspectionId || !warning || typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(`inspection_submit_warning_${inspectionId}`, warning)
  } catch {
    // Non-blocking: warning persistence must not stop a completed submit.
  }
}

function hasEsmIdCardPhotos(extras) {
  return Array.isArray(extras?.id_card_photo_urls) && extras.id_card_photo_urls.some((u) => typeof u === 'string' && u.trim())
}

function normalizeOptionObjects(rawOptions) {
  const source = Array.isArray(rawOptions)
    ? rawOptions
    : rawOptions == null || rawOptions === ''
      ? []
      : String(rawOptions).split(/\r?\n|,/)
  const seen = new Set()
  return source
    .map((opt) => {
      const value = typeof opt === 'string' ? opt : opt?.value ?? opt?.id ?? opt?.email ?? opt?.label ?? ''
      const label = typeof opt === 'string' ? opt : opt?.label ?? opt?.name ?? opt?.email ?? opt?.value ?? opt?.id ?? ''
      return {
        value: String(value || '').trim(),
        label: String(label || '').trim(),
      }
    })
    .filter((opt) => {
      if (!opt.value || !opt.label || seen.has(opt.value)) return false
      seen.add(opt.value)
      return true
    })
}

function isIssueRecipientPeopleOption(person) {
  return person?.issue_recipient === true
}

function getCaretakerRecipientOptions(question, peopleOptions) {
  const issueRecipientPeople = (Array.isArray(peopleOptions) ? peopleOptions : []).filter(isIssueRecipientPeopleOption)
  return normalizeOptionObjects(issueRecipientPeople)
}

function getCaretakerFixedEmailDestination(question) {
  const category = String(question?.action_category || question?.category || '').toLowerCase()
  if (category === 'asb') return 'Tenancy.Service@croydon.gov.uk'
  if (category === 'fire_safety') return FIRE_SAFETY_RECIPIENT_EMAIL
  if (category === 'repairs') return 'internalhousingrepairs@croydon.gov.uk'
  return ''
}

function CaretakerYesNoButtons({ id, value, onChange, mobileStacked = false }) {
  const selected = value === 'Yes' || value === 'No' || value === 'NA' ? value : ''
  return (
    <div style={{ display: 'flex', gap: mobileStacked ? 10 : 8, flexWrap: 'wrap', width: '100%' }}>
      {['Yes', 'No', 'NA'].map((label, idx) => {
        const sel = selected === label
        const colors = CARETAKER_YN_COLORS[label]
        return (
          <button
            key={label}
            type="button"
            id={idx === 0 && id ? id : undefined}
            onClick={() => onChange(label)}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: sel ? `2px solid ${colors.border}` : `1px solid ${colors.border}`,
              background: sel ? colors.selectedBg : colors.bg,
              color: sel ? '#fff' : colors.text,
              fontWeight: 700,
              boxShadow: sel ? `0 0 0 3px ${colors.bg}` : 'none',
              minHeight: mobileStacked ? 50 : 42,
              minWidth: mobileStacked ? 86 : 58,
              flex: mobileStacked ? '1 1 86px' : undefined,
              fontSize: mobileStacked ? '1rem' : undefined,
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

function InspectionQuestion({
  question,
  value,
  onChange,
  error,
  errorComment,
  errorPhotos,
  errorRecipient,
  errorAuthorisation,
  errorAuthorisationName,
  errorVehicleMake,
  errorVehicleModel,
  errorVehicleRegistration,
  errorCostCode,
  reportingOfficerName = '',
  answerExtras,
  onAnswerExtras,
  createActionOnNo,
  isNvTemplate = false,
  expandedByQuestionId = {},
  peopleOptions = [],
  standardInspectionForm = false,
  caretakerPartLabel = null,
  caretakerTemplate = false,
  estateInspectionForm = false,
  esmInspectionForm = false,
  estateChecklistIndex,
  estateDisplayNumber,
  mobileStackedForm = false,
  lightCommentTextarea = false,
  section = null,
  onPhotoUploadStatusChange,
  onPendingLocalPhotoDraftSaved,
}) {
  const [estateApiCostCodes, setEstateApiCostCodes] = useState([])
  const expandedSectionRef = useRef(null)
  const didScrollRef = useRef(false)
  const rawCostBlob = `${question.question_text || ''} ${question.label || ''}`.toLowerCase()
  const estateCostCodeSelectNeedsApi =
    (estateInspectionForm || esmInspectionForm || question.esm_q4_abandoned_vehicle === true) &&
    (() => {
      const qt = getQuestionType(question)
      if (question.esm_q4_abandoned_vehicle === true) return true
      if (qt !== 'select' && qt !== 'single_select') return false
      if ((question.options || []).length > 0) return false
      return (
        rawCostBlob.includes('cost code') ||
        rawCostBlob.includes('costcode') ||
        rawCostBlob.includes('cost_code')
      )
    })()

  useEffect(() => {
    if (!estateCostCodeSelectNeedsApi || !isBrowserOnline()) {
      setEstateApiCostCodes([])
      return undefined
    }
    let cancelled = false
    ;(async () => {
      try {
        const res = await safeFetch('/api/cost-codes', { cache: 'no-store', credentials: 'include' })
        if (!res?.ok || cancelled) return
        const rows = await res.json()
        if (!Array.isArray(rows) || cancelled) return
        setEstateApiCostCodes(
          rows
            .map((c) => ({
              value: c.code,
              label: c.description ? `${c.code} - ${c.description}` : String(c.code),
            }))
            .filter((x) => x.value)
        )
      } catch {
        if (!cancelled) setEstateApiCostCodes([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [estateCostCodeSelectNeedsApi, question.id])

  const id = `answer-${question.id}`

  const rawLayoutType = String(question.question_type_raw ?? '').toLowerCase()
  const isExplicitAirtableLayoutRow =
    /instruction|section_header|divider|^info$|^static$|^label$/i.test(rawLayoutType)
  const skipInstructionalBlockForEstateChecklistRow =
    estateInspectionForm && estateChecklistIndex != null && !isExplicitAirtableLayoutRow

  const eq = estateEffectiveQuestionForRendering(question, estateInspectionForm, estateChecklistIndex, esmInspectionForm)
  const qType = getQuestionType(eq)
  const estatePhotoAllowed = estateInspectionForm && estateShowsPhotoFromAirtable(question, eq)

  const esmDisplayQuestionText =
    (estateInspectionForm || esmInspectionForm) && isEsmLightFittingsCleanlinessQuestion(question)
      ? 'Please confirm the overall rating for cleanliness of light fittings'
      : question.question_text
  const labelText = caretakerPartLabel || esmDisplayQuestionText
  const displayPrimaryLabel =
    estateInspectionForm && estateDisplayNumber != null ? (
      <>
        <span
          style={{
            fontWeight: 700,
            color: '#111827',
            marginRight: '0.35rem',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {estateDisplayNumber}.
        </span>
        {labelText}
      </>
    ) : (
      labelText
    )
  const nvLabel = isNvTemplate ? getNvQuestionStepLabel(question) : null
  const nvHeading =
    nvLabel != null ? (
      <p
        style={{
          fontSize: '0.8125rem',
          fontWeight: 600,
          color: '#1E3A8A',
          marginBottom: '0.5rem',
          letterSpacing: '0.02em',
        }}
      >
        {nvLabel}
      </p>
    ) : null
  const opts = Array.isArray(question.options) ? question.options : normalizeOptionObjects(question.options)
  const isRequired = question.is_required
  const yesNoNaValue = normalizeYesNoNaValue(value)
  const isNo = yesNoNaValue === 'No'
  const isYes = yesNoNaValue === 'Yes'
  const extras = answerExtras && typeof answerExtras === 'object' ? answerExtras : { comment: '', photo_urls: [] }
  const commentWhen = question.comment_required_when
  const photoWhen = question.photo_required_when
  const typeIncludesPhoto = !!question.type_includes_photo
  const caretakerAlwaysPhoto =
    caretakerTemplate &&
    qType !== 'photo' &&
    !question.caretaker_routing_bundle &&
    question.caretaker_photo_always !== false
  const caretakerSimplePhotoCapture = caretakerTemplate && question.caretaker_simple_photo_capture === true
  const caretakerPhotosAdded = caretakerAlwaysPhoto && hasQuestionPhotos(extras)
  const caretakerShowCommentFromPhoto = caretakerPhotosAdded && question.caretaker_comment_on_photo !== false
  const caretakerShowCommentOnYes = caretakerTemplate && question.caretaker_comment_on_yes && isYes
  const caretakerShowPhotoOnYes = caretakerTemplate && question.caretaker_photo_on_yes && isYes
  const esmInspectionQuestion = estateInspectionForm || esmInspectionForm
  const esmRole = esmInspectionQuestion ? getEsmQuestionRole(question) : ''
  const esmGradedQuestion = esmInspectionQuestion && qType === 'graded'
  const esmLiftPhotoComment =
    esmInspectionQuestion &&
    (esmRole === 'lifts_comment' || isEsmLiftQuestion(question)) &&
    hasQuestionPhotos(extras)
  const sectionDisplayNumber = Number(
    section?.esm_display_number ??
      section?.esm_display_order ??
      section?.sort_order ??
      section?.section_order ??
      section?.order ??
      0
  )
  const sectionText = normalizeQuestionTextForMatch(
    `${section?.title || ''} ${section?.name || ''} ${section?.label || ''}`
  )
  const esmIssueSectionByTitle =
    sectionText.includes('health and safety') ||
    sectionText.includes('fire safety')
  const isEsmSection11Or13IssueQuestion =
    esmInspectionQuestion &&
    qType === 'yes_no' &&
    (esmRole === 'health_safety_issue' ||
      esmRole === 'fire_safety_issue' ||
      ((sectionDisplayNumber === 11 || sectionDisplayNumber === 13 || esmIssueSectionByTitle) &&
        isEsmYesNoIssueQuestionByText(question)))
  const esmCommentAlways = esmInspectionQuestion && question.esm_comment_always === true && !estatePhotoAllowed
  const esmCommentOnPhoto =
    esmInspectionQuestion &&
    (esmGradedQuestion || question.esm_comment_on_photo === true || esmRole === 'garages') &&
    hasQuestionPhotos(extras)
  const esmShowComment =
    ((isEsmSection11Or13IssueQuestion && isYes) || !isEsmSection11Or13IssueQuestion) &&
    (esmCommentAlways || esmCommentOnPhoto || esmLiftPhotoComment)
  const esmPhotosAdded = hasQuestionPhotos(extras)
  const esmRecipientOptions = normalizeOptionObjects(
    question.esm_use_people_recipients === true ||
      question.esm_recipient_on_yes === true ||
      question.esm_recipient_on_photo === true ||
      question.caretaker_recipient_on_yes === true ||
      question.caretaker_recipient_always === true
      ? peopleOptions
      : []
  )
  const esmSection11Or13PeopleRecipient =
    isEsmSection11Or13IssueQuestion &&
    question.esm_recipient_on_yes === true &&
    question.esm_use_people_recipients === true &&
    isYes
  const esmShowRecipientDropdown =
    esmInspectionQuestion &&
    ((esmRecipientOptions.length > 0 &&
      ((question.esm_recipient_on_yes === true && isYes) ||
        (question.esm_recipient_on_photo === true && esmPhotosAdded))) ||
      esmSection11Or13PeopleRecipient)
  const esmMissingEmailWarning = esmInspectionQuestion && isYes ? String(question.esm_missing_email_warning || '') : ''
  const caretakerShowCommentWithPhotoUpload =
    caretakerAlwaysPhoto && !caretakerSimplePhotoCapture && question.caretaker_comment_on_photo === true
  const showCaretakerPhotoCommentUnderUpload =
    caretakerShowCommentWithPhotoUpload ||
    (caretakerShowCommentFromPhoto && !caretakerShowCommentOnYes) ||
    (caretakerShowCommentOnYes && caretakerShowPhotoOnYes)
  const caretakerRecipientOptions = getCaretakerRecipientOptions(question, peopleOptions)
  const showComment =
    !esmInspectionQuestion &&
    ((commentWhen === 'on_no' && isNo) ||
      (commentWhen === 'on_yes' && isYes) ||
      commentWhen === 'always' ||
      (caretakerShowCommentFromPhoto && !showCaretakerPhotoCommentUnderUpload) ||
      (caretakerShowCommentOnYes && !showCaretakerPhotoCommentUnderUpload))
  const photoRequired =
    (photoWhen === 'on_no' && isNo) || (photoWhen === 'on_yes' && isYes) || photoWhen === 'always'
  const caretakerYesTriggersFollowUp = caretakerTemplate && question.caretaker_recipient_on_yes
  const actionRecipientWhen = question.action_recipient_required_when
  const showActionRecipient =
    !esmInspectionQuestion &&
    !question.esm_recipient_on_yes &&
    ((actionRecipientWhen === 'on_yes' && isYes) ||
      (actionRecipientWhen === 'on_no' && isNo) ||
      actionRecipientWhen === 'always' ||
      question.caretaker_recipient_always === true)
  const showCaretakerRecipientDropdown =
    ((question.caretaker_recipient_on_yes && isYes) || showActionRecipient) && caretakerRecipientOptions.length > 0
  const esmQ4AbandonedVehicle = esmInspectionQuestion && question.esm_q4_abandoned_vehicle === true
  const esmYesNoIssueQuestion =
    esmInspectionQuestion &&
    qType === 'yes_no' &&
    !esmQ4AbandonedVehicle &&
    Boolean(
      isEsmYesNoIssueQuestionByText(question) ||
        esmRole ||
        question.esm_recipient_on_yes ||
        question.esm_email_on_yes ||
        question.triggers_email ||
        question.require_photo_on_yes ||
        question.include_photo ||
        question.type_includes_photo
    )
  const esmShowPhotoComment =
    esmInspectionQuestion &&
    qType !== 'photo' &&
    !esmQ4AbandonedVehicle &&
    (!esmYesNoIssueQuestion || isYes)
  const esmPhotoAllowed =
    esmShowPhotoComment && (esmGradedQuestion || estatePhotoAllowed || question.include_photo || question.type_includes_photo)
  const esmUseDedicatedFollowUp =
    esmInspectionQuestion &&
    qType === 'yes_no' &&
    isYes &&
    !esmQ4AbandonedVehicle &&
    (esmPhotoAllowed ||
      esmShowRecipientDropdown ||
      Boolean(esmMissingEmailWarning) ||
      esmRole ||
      isEsmSection11Or13IssueQuestion)
  const caretakerYesCreatesAction =
    caretakerTemplate &&
    isYes &&
    (question.action_trigger_on === 'yes' || question.issue_triggers_on === 'yes') &&
    question.create_action_on_yes !== false
  const showActionBlock =
    qType === 'yes_no' &&
    !esmInspectionQuestion &&
    !esmQ4AbandonedVehicle &&
    ((isNo && createActionOnNo) ||
      showActionRecipient ||
      (caretakerYesTriggersFollowUp && isYes && question.create_action_on_yes !== false) ||
      caretakerYesCreatesAction)
  const caretakerFixedEmailDestination =
    caretakerTemplate && isYes && showActionBlock ? getCaretakerFixedEmailDestination(question) : ''
  const isExpanded = isNvTemplate && !!expandedByQuestionId[question.id]
  const suppressEsmSection11Or13StandaloneComment =
    isEsmSection11Or13IssueQuestion && esmUseDedicatedFollowUp
  const showStandaloneComment =
    showComment &&
    !suppressEsmSection11Or13StandaloneComment &&
    !(caretakerTemplate && showCaretakerPhotoCommentUnderUpload)
  const showCommentPhotoBlock =
    !esmUseDedicatedFollowUp &&
    !isEsmSection11Or13IssueQuestion &&
    (showComment ||
      showActionBlock ||
      (caretakerAlwaysPhoto && !caretakerSimplePhotoCapture) ||
      caretakerShowPhotoOnYes ||
      esmShowRecipientDropdown ||
      Boolean(esmMissingEmailWarning) ||
      isExpanded)
  const showPhotoInYesNoFollowUp =
    !esmYesNoIssueQuestion &&
    !caretakerSimplePhotoCapture &&
    (!isNvTemplate ||
      photoRequired ||
      (question.caretaker_recipient_on_yes && isYes) ||
      !!extras.raise_issue ||
      caretakerAlwaysPhoto ||
      caretakerShowPhotoOnYes)
  useEffect(() => {
    if (!isNvTemplate || !showCommentPhotoBlock) {
      didScrollRef.current = false
      return
    }
    if (expandedSectionRef.current && !didScrollRef.current) {
      didScrollRef.current = true
      expandedSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [isNvTemplate, showCommentPhotoBlock])

  useEffect(() => {
    if (!esmQ4AbandonedVehicle || !isYes) return
    const officer = String(reportingOfficerName || '').trim()
    if (!officer) return
    if (String(extras.authorisation_name || '').trim() === officer) return
    onAnswerExtras?.(question.id, { authorisation_name: officer })
  }, [esmQ4AbandonedVehicle, extras.authorisation_name, isYes, onAnswerExtras, question.id, reportingOfficerName])

  if (isEstateInspectionInstructionalQuestion(question) && !skipInstructionalBlockForEstateChecklistRow) {
    const rawParts = [
      caretakerPartLabel || question.question_text,
      question.resident_wording,
      question.instructions,
      question.helper_text,
    ].filter((p) => p != null && String(p).trim())
    const seen = new Set()
    const unique = []
    for (const p of rawParts) {
      const t = String(p).trim()
      if (seen.has(t)) continue
      seen.add(t)
      unique.push(t)
    }
    return (
      <div
        style={{
          marginBottom: '1rem',
          padding: '0.75rem 1rem',
          backgroundColor: '#f9fafb',
          borderRadius: '0.375rem',
          border: '1px solid #e5e7eb',
        }}
      >
        {unique.map((text, i) => (
          <p
            key={i}
            style={{
              margin: i ? '0.65rem 0 0' : 0,
              fontSize: '0.9375rem',
              color: '#374151',
              whiteSpace: 'pre-wrap',
              lineHeight: 1.55,
            }}
          >
            {estateInspectionForm && estateDisplayNumber != null && i === 0 ? (
              <>
                <span style={{ fontWeight: 700, color: '#111827', marginRight: '0.35rem', fontVariantNumeric: 'tabular-nums' }}>
                  {estateDisplayNumber}.
                </span>
                {text}
              </>
            ) : (
              text
            )}
          </p>
        ))}
      </div>
    )
  }

  const stdInspection = standardInspectionForm && !isNvTemplate
  const isStdConditionRow = stdInspection && questionIsStandardInspectionConditionRow(eq)
  const isStdIssueRow = stdInspection && questionIsStandardInspectionIssueRow(question)
  const textareaSurface = isNvTemplate
    ? NV_TEXTAREA_SURFACE
    : lightCommentTextarea
      ? COMMENT_TEXTAREA_SURFACE
      : {}
  const commentTextareaClassName = !isNvTemplate && lightCommentTextarea ? 'inspection-comment-textarea' : undefined
  const questionWrapStyle = {
    marginBottom: mobileStackedForm ? '1.15rem' : '1rem',
    width: '100%',
    boxSizing: 'border-box',
  }
  const followUpStyle = {
    marginTop: '1rem',
    padding: mobileStackedForm ? '1rem' : '1rem',
    background: showActionBlock ? '#fef3c7' : '#f9fafb',
    borderRadius: mobileStackedForm ? '0.5rem' : '0.375rem',
    border: `1px solid ${showActionBlock ? '#f59e0b' : '#e5e7eb'}`,
    width: '100%',
    boxSizing: 'border-box',
  }

  const handleChange = (val) => {
    onChange(question.id, val)
    if (qType === 'yes_no' && onAnswerExtras) {
      if (esmQ4AbandonedVehicle && (val === 'No' || val === 'NA')) {
        onAnswerExtras(question.id, {
          comment: '',
          photo_urls: [],
          id_card_photo_urls: [],
          vehicle_colour: '',
          vehicle_make: '',
          vehicle_model: '',
          vehicle_make_model: '',
          vehicle_registration: '',
          authorisation_name: '',
          cost_code: '',
        })
      } else if (esmQ4AbandonedVehicle) {
        return
      } else if (esmInspectionQuestion && qType === 'yes_no' && (val === 'No' || val === 'NA')) {
        onAnswerExtras(question.id, { comment: '', photo_urls: [], recipient_person_id: '' })
      } else if (question.esm_recipient_on_yes && (val === 'No' || val === 'NA')) {
        onAnswerExtras(question.id, { recipient_person_id: '' })
      } else if (actionRecipientWhen && !showRecipientForAnswer(actionRecipientWhen, val)) {
        onAnswerExtras(question.id, { comment: '', photo_urls: [], recipient_person_id: '' })
      } else if (caretakerYesTriggersFollowUp && (val === 'No' || val === 'NA')) {
        onAnswerExtras(question.id, { comment: '', photo_urls: [], recipient_person_id: '' })
      } else if (commentWhen === 'on_yes' && (val === 'No' || val === 'NA')) {
        onAnswerExtras(question.id, { comment: '', photo_urls: [] })
      } else if (
        !caretakerTemplate &&
        !caretakerAlwaysPhoto &&
        !caretakerYesTriggersFollowUp &&
        (val === 'Yes' || val === 'NA')
      ) {
        onAnswerExtras(question.id, { comment: '', photo_urls: [] })
      }
    }
  }

  const setExtras = (updates) => {
    if (onAnswerExtras) onAnswerExtras(question.id, updates)
  }
  const flushLocalPhotoDraft = (patch) => {
    onPendingLocalPhotoDraftSaved?.({
      target: 'answer_extras',
      questionId: question.id,
      patch,
    })
  }

  const photoId = `photo-${question.id}`
  const photoBlock = (
    <div style={{ marginTop: '0.75rem' }}>
      <PhotoUploadControl
        id={photoId}
        value={capActionPhotoUrls(extras.photo_urls)}
        onChange={(urls) => setExtras({ photo_urls: capActionPhotoUrls(urls) })}
        onPendingLocalPhotoSaved={(urls) =>
          flushLocalPhotoDraft({ photo_urls: capActionPhotoUrls(urls) })
        }
        onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
        required={photoRequired}
        error={errorPhotos}
        label={
          photoRequired
            ? `Add photos (up to ${MAX_ACTION_PHOTOS}) *`
            : `Add photos (up to ${MAX_ACTION_PHOTOS})`
        }
        multiple
        mobileStacked={mobileStackedForm}
      />
      {showCaretakerPhotoCommentUnderUpload && (
        <div style={{ marginTop: '0.75rem' }}>
          <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
            {caretakerShowCommentOnYes ? 'Comment' : 'Comment (optional)'}
            {caretakerShowCommentOnYes && <span style={{ color: '#ef4444' }}>*</span>}
          </label>
          <textarea
            className={commentTextareaClassName}
            id={`comment-${question.id}`}
            name={`comment-${question.id}`}
            value={extras.comment || ''}
            onChange={(e) => setExtras({ comment: e.target.value })}
            placeholder={caretakerShowCommentOnYes ? 'Add details for the action' : 'Add a comment for this photo'}
            rows={2}
            style={{
              ...textareaSurface,
              width: '100%',
              padding: mobileStackedForm ? '0.75rem' : '0.5rem',
              border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
              borderRadius: '0.375rem',
              fontSize: mobileStackedForm ? '1rem' : '0.875rem',
              fontFamily: 'inherit',
              minHeight: mobileStackedForm ? 96 : undefined,
              boxSizing: 'border-box',
            }}
          />
          {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
        </div>
      )}
    </div>
  )
  const esmAbandonedVehiclePhotoBlock = (
    <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.75rem' }}>
      <div>
        <label htmlFor={`vehicle-photo-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
          Vehicle/issue photo <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
        </label>
        <PhotoUploadControl
          id={`vehicle-photo-${question.id}`}
          value={Array.isArray(extras.photo_urls) ? extras.photo_urls : []}
          onChange={(urls) => setExtras({ photo_urls: urls })}
          onPendingLocalPhotoSaved={(urls) => flushLocalPhotoDraft({ photo_urls: urls })}
          onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(`${question.id}:vehicle`, uploading)}
          required
          error={errorPhotos}
          label="Add vehicle/issue photo"
          multiple={false}
          mobileStacked={mobileStackedForm}
        />
      </div>
      <div>
        <label htmlFor={`id-card-photo-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
          ID badge photo <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
        </label>
        <PhotoUploadControl
          id={`id-card-photo-${question.id}`}
          value={Array.isArray(extras.id_card_photo_urls) ? extras.id_card_photo_urls : []}
          onChange={(urls) => setExtras({ id_card_photo_urls: urls })}
          onPendingLocalPhotoSaved={(urls) => flushLocalPhotoDraft({ id_card_photo_urls: urls })}
          onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(`${question.id}:id-card`, uploading)}
          required
          error={errorPhotos && !hasEsmIdCardPhotos(extras) ? errorPhotos : undefined}
          label="Add ID badge photo"
          multiple={false}
          mobileStacked={mobileStackedForm}
        />
        <p style={{ margin: '0.35rem 0 0', fontSize: '0.8125rem', color: '#6b7280' }}>
          ID badge photo
        </p>
      </div>
    </div>
  )
  const simplePhotoBlock = (
    <div style={{ marginTop: '0.75rem' }}>
      <PhotoUploadControl
        id={photoId}
        value={Array.isArray(extras.photo_urls) ? extras.photo_urls : []}
        onChange={(urls) => setExtras({ photo_urls: urls })}
        onPendingLocalPhotoSaved={(urls) => flushLocalPhotoDraft({ photo_urls: urls })}
        onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
        error={errorPhotos}
        label="Add photo"
        mobileStacked={mobileStackedForm}
      />
      {caretakerShowCommentFromPhoto && (
        <div style={{ marginTop: '0.75rem' }}>
          <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
            Comment (optional)
          </label>
          <textarea
            className={commentTextareaClassName}
            id={`comment-${question.id}`}
            name={`comment-${question.id}`}
            value={extras.comment || ''}
            onChange={(e) => setExtras({ comment: e.target.value })}
            placeholder="Add a comment for this photo"
            rows={2}
            style={{
              ...textareaSurface,
              width: '100%',
              padding: mobileStackedForm ? '0.75rem' : '0.5rem',
              border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
              borderRadius: '0.375rem',
              fontSize: mobileStackedForm ? '1rem' : '0.875rem',
              fontFamily: 'inherit',
              minHeight: mobileStackedForm ? 96 : undefined,
              boxSizing: 'border-box',
            }}
          />
          {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
        </div>
      )}
    </div>
  )
  const esmCommentBlock = esmShowComment ? (
    <div style={{ marginTop: '0.75rem' }}>
      <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
        {question.esm_comment_label || 'Comment'}
      </label>
      {question.esm_comment_helper ? (
        <p style={{ margin: '0 0 0.5rem', fontSize: '0.8125rem', color: '#6b7280' }}>
          {question.esm_comment_helper}
        </p>
      ) : null}
      <textarea
        className={commentTextareaClassName}
        id={`comment-${question.id}`}
        name={`comment-${question.id}`}
        value={extras.comment || ''}
        onChange={(e) => setExtras({ comment: e.target.value })}
        rows={2}
        style={{
          ...textareaSurface,
          width: '100%',
          padding: mobileStackedForm ? '0.75rem' : '0.5rem',
          border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
          borderRadius: '0.375rem',
          fontSize: mobileStackedForm ? '1rem' : '0.875rem',
          fontFamily: 'inherit',
          minHeight: mobileStackedForm ? 96 : undefined,
          boxSizing: 'border-box',
        }}
      />
      {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
    </div>
  ) : null
  const esmPhotoCommentBlock = esmShowPhotoComment ? (
    <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.75rem' }}>
      {esmPhotoAllowed ? photoBlock : null}
      {esmShowComment ? esmCommentBlock : null}
      {question.esm_confirmation_message ? (
        <p style={{ margin: 0, fontSize: '0.875rem', color: '#166534', fontWeight: 600 }}>
          {question.esm_confirmation_message}
        </p>
      ) : null}
      {esmShowRecipientDropdown && question.esm_recipient_on_photo ? (
        <div>
          <label htmlFor={`esm-photo-recipient-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
            {question.esm_recipient_label || 'Email recipient'} <span style={{ color: '#ef4444' }}>*</span>
          </label>
          {question.esm_recipient_helper ? (
            <p style={{ margin: '0 0 0.5rem', fontSize: '0.8125rem', color: '#6b7280' }}>
              {question.esm_recipient_helper}
            </p>
          ) : null}
          <select
            id={`esm-photo-recipient-${question.id}`}
            value={extras.recipient_person_id || ''}
            onChange={(e) => setExtras({ recipient_person_id: e.target.value })}
            style={{
              width: '100%',
              padding: '0.75rem',
              border: errorRecipient ? '1px solid #ef4444' : '1px solid #d1d5db',
              borderRadius: '0.375rem',
              fontSize: '1rem',
              backgroundColor: 'white',
              minHeight: mobileStackedForm ? 48 : undefined,
              boxSizing: 'border-box',
            }}
          >
            <option value="">Select recipient…</option>
            {esmRecipientOptions.map((opt) => (
              <option key={`esm-photo-recipient-${question.id}-${opt.value}`} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {errorRecipient && <p style={{ margin: '0.35rem 0 0', fontSize: '0.875rem', color: '#ef4444' }}>{errorRecipient}</p>}
        </div>
      ) : null}
    </div>
  ) : null
  const esmDefaultPhotoCommentBlock = esmUseDedicatedFollowUp || esmYesNoIssueQuestion ? null : esmPhotoCommentBlock

  const buttonGroup = (optionList, firstButtonId) => (
    <div style={{ display: 'flex', gap: mobileStackedForm ? 10 : '10px', flexWrap: 'wrap', width: '100%' }}>
      {(optionList || []).map((opt, idx) => {
        const label = typeof opt === 'string' ? opt : (opt?.label ?? opt?.value ?? opt)
        const val = typeof opt === 'string' ? opt : (opt?.value ?? opt?.label ?? opt)
        const isSelected = value === val || value === label
        return (
          <button
            key={`${val || label}-${idx}`}
            type="button"
            id={idx === 0 && firstButtonId ? firstButtonId : undefined}
            onClick={() => handleChange(val)}
            style={getGradeButtonStyle(label, isSelected, {
              padding: mobileStackedForm ? '12px 14px' : '12px 16px',
              minHeight: mobileStackedForm ? 50 : 48,
              minWidth: mobileStackedForm ? 64 : undefined,
              flex: mobileStackedForm ? '1 1 64px' : undefined,
              fontSize: mobileStackedForm ? '1rem' : '0.9375rem',
              borderRadius: mobileStackedForm ? '0.5rem' : '0.375rem',
            })}
          >
            {label}
          </button>
        )
      })}
    </div>
  )

  if (qType === 'caretaker_routing_bundle') {
    return (
      <div style={questionWrapStyle}>
        <CaretakerRoutingBundle
          question={question}
          answerExtras={answerExtras}
          onAnswerExtras={onAnswerExtras}
          onPendingLocalPhotoSaved={(urls) => flushLocalPhotoDraft({ photo_urls: urls })}
          onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
          errorComment={errorComment}
          errorPhotos={errorPhotos}
          textareaStyle={textareaSurface}
          textareaClassName={commentTextareaClassName}
          peopleOptions={peopleOptions}
          mobileStacked={mobileStackedForm}
        />
      </div>
    )
  }

  if (qType === 'yes_no') {
    return (
      <div style={questionWrapStyle}>
        {nvHeading}
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        {esmInspectionQuestion ? <EstateQuestionInstructionBlock question={question} /> : null}
        {caretakerTemplate ? (
          <CaretakerYesNoButtons id={id} value={yesNoNaValue} onChange={(val) => handleChange(val)} mobileStacked={mobileStackedForm} />
        ) : (
          <YesNoNaButtons
            id={id}
            value={yesNoNaValue}
            onChange={(val) => handleChange(val)}
            mobileStacked={mobileStackedForm}
          />
        )}
        {esmQ4AbandonedVehicle && isYes && (
          <div style={{ ...followUpStyle, background: '#f9fafb', borderColor: '#e5e7eb' }}>
            <p style={{ fontWeight: 600, marginBottom: '0.75rem', color: '#374151' }}>
              Action will be created automatically
            </p>
            {esmAbandonedVehiclePhotoBlock}
            {errorPhotos && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorPhotos}</p>}
            <div
              style={{
                marginTop: '0.75rem',
                marginBottom: '0.75rem',
                padding: mobileStackedForm ? '0.75rem' : '0.65rem 0.75rem',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '0.375rem',
                color: '#1f2937',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                lineHeight: 1.5,
              }}
            >
              {ESM_ABANDONED_VEHICLE_AUTHORISATION_STATEMENT}
            </div>
            {errorAuthorisation && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorAuthorisation}</p>}
            {(errorPhotos || errorAuthorisationName || errorVehicleMake || errorVehicleModel || errorVehicleRegistration || errorCostCode) ? (
              <div style={{ marginBottom: '0.75rem', padding: '0.65rem 0.75rem', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '0.375rem' }}>
                <p style={{ margin: '0 0 0.35rem', fontSize: '0.875rem', fontWeight: 600, color: '#991b1b' }}>
                  Complete these details before the AVS referral is sent
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.1rem', color: '#991b1b', fontSize: '0.875rem' }}>
                  {[errorPhotos, errorAuthorisationName, errorVehicleMake, errorVehicleModel, errorVehicleRegistration, errorCostCode]
                    .filter(Boolean)
                    .map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                </ul>
              </div>
            ) : null}
            <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', color: '#374151' }}>
              <span style={{ fontWeight: 600 }}>Reporting officer: </span>
              {reportingOfficerName || extras.authorisation_name || 'Name not available'}
            </p>
            {!reportingOfficerName ? (
              <>
                <label htmlFor={`authorisation-name-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  Reporting officer name <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
                </label>
                <input
                  id={`authorisation-name-${question.id}`}
                  type="text"
                  value={extras.authorisation_name || ''}
                  onChange={(e) => setExtras({ authorisation_name: e.target.value })}
                  placeholder="Enter your name"
                  style={{
                    width: '100%',
                    padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                    border: errorAuthorisationName ? '1px solid #ef4444' : '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                    fontFamily: 'inherit',
                    marginBottom: '0.75rem',
                    minHeight: mobileStackedForm ? 48 : undefined,
                    boxSizing: 'border-box',
                  }}
                />
              </>
            ) : null}
            {errorAuthorisationName && <p style={{ marginTop: -8, marginBottom: '0.75rem', fontSize: '0.875rem', color: '#ef4444' }}>{errorAuthorisationName}</p>}
            <label htmlFor={`vehicle-colour-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Colour
            </label>
            <input
              id={`vehicle-colour-${question.id}`}
              type="text"
              value={extras.vehicle_colour || ''}
              onChange={(e) => setExtras({ vehicle_colour: e.target.value })}
              placeholder="Enter vehicle colour"
              style={{
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 48 : undefined,
                boxSizing: 'border-box',
              }}
            />
            <label htmlFor={`vehicle-make-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Vehicle make <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
            </label>
            <input
              id={`vehicle-make-${question.id}`}
              type="text"
              value={extras.vehicle_make || extras.vehicle_make_model || ''}
              onChange={(e) => setExtras({ vehicle_make: e.target.value, vehicle_make_model: '' })}
              placeholder="Enter vehicle make"
              style={{
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: errorVehicleMake ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 48 : undefined,
                boxSizing: 'border-box',
              }}
            />
            {errorVehicleMake && <p style={{ marginTop: -8, marginBottom: '0.75rem', fontSize: '0.875rem', color: '#ef4444' }}>{errorVehicleMake}</p>}
            <label htmlFor={`vehicle-model-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Vehicle model <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
            </label>
            <input
              id={`vehicle-model-${question.id}`}
              type="text"
              value={extras.vehicle_model || ''}
              onChange={(e) => setExtras({ vehicle_model: e.target.value })}
              placeholder="Enter vehicle model"
              style={{
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: errorVehicleModel ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 48 : undefined,
                boxSizing: 'border-box',
              }}
            />
            {errorVehicleModel && <p style={{ marginTop: -8, marginBottom: '0.75rem', fontSize: '0.875rem', color: '#ef4444' }}>{errorVehicleModel}</p>}
            <label htmlFor={`vehicle-registration-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Registration number <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
            </label>
            <input
              id={`vehicle-registration-${question.id}`}
              type="text"
              value={extras.vehicle_registration || ''}
              onChange={(e) => setExtras({ vehicle_registration: e.target.value })}
              placeholder="Enter registration number"
              style={{
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: errorVehicleRegistration ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 48 : undefined,
                boxSizing: 'border-box',
              }}
            />
            {errorVehicleRegistration && <p style={{ marginTop: -8, marginBottom: '0.75rem', fontSize: '0.875rem', color: '#ef4444' }}>{errorVehicleRegistration}</p>}
            <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Comment/location
            </label>
            <textarea
              className={commentTextareaClassName}
              id={`comment-${question.id}`}
              value={extras.comment || ''}
              onChange={(e) => setExtras({ comment: e.target.value })}
              rows={3}
              placeholder="Location, door number, access codes, or other details"
              style={{
                ...textareaSurface,
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 96 : undefined,
                boxSizing: 'border-box',
              }}
            />
            {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
            <label htmlFor={`cost-code-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Cost code <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>
            </label>
            <select
              id={`cost-code-${question.id}`}
              value={extras.cost_code || ''}
              onChange={(e) => setExtras({ cost_code: e.target.value })}
              style={{
                width: '100%',
                padding: '0.75rem',
                border: errorCostCode ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: '1rem',
                backgroundColor: 'white',
                marginBottom: '0.75rem',
                minHeight: mobileStackedForm ? 48 : undefined,
                boxSizing: 'border-box',
              }}
            >
              <option value="">Select cost code…</option>
              {estateApiCostCodes.map((costCode) => (
                <option key={costCode.value} value={costCode.value}>
                  {costCode.label}
                </option>
              ))}
            </select>
            {errorCostCode && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorCostCode}</p>}
          </div>
        )}
        {esmUseDedicatedFollowUp && (
          <div style={{ ...followUpStyle, background: '#f9fafb', borderColor: '#e5e7eb', display: 'grid', gap: '0.75rem' }}>
            {(question.esm_email_on_yes || question.triggers_email || question.esm_recipient_on_yes) ? (
              <p style={{ fontWeight: 600, margin: 0, color: '#374151' }}>
                Action will be created automatically
              </p>
            ) : null}
            {esmPhotoCommentBlock}
            {esmShowRecipientDropdown && !question.esm_recipient_on_photo && (
              <div>
                <label htmlFor={`esm-recipient-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  {question.esm_recipient_label || 'Email recipient'} <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <select
                  id={`esm-recipient-${question.id}`}
                  value={extras.recipient_person_id || ''}
                  onChange={(e) => setExtras({ recipient_person_id: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    border: errorRecipient ? '1px solid #ef4444' : '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    fontSize: '1rem',
                    backgroundColor: 'white',
                    minHeight: mobileStackedForm ? 48 : undefined,
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="">Select recipient…</option>
                  {esmRecipientOptions.map((opt) => (
                    <option key={`esm-dedicated-recipient-${question.id}-${opt.value}`} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {errorRecipient && <p style={{ margin: '0.35rem 0 0', fontSize: '0.875rem', color: '#ef4444' }}>{errorRecipient}</p>}
              </div>
            )}
            {esmMissingEmailWarning ? (
              <p style={{ margin: 0, fontSize: '0.875rem', color: '#b45309' }}>
                {esmMissingEmailWarning}
              </p>
            ) : null}
          </div>
        )}
        {showCommentPhotoBlock && (
          <div ref={isNvTemplate ? expandedSectionRef : undefined} style={followUpStyle}>
            {showActionBlock && (
              <div style={{ marginBottom: '0.75rem' }}>
                <p style={{ fontWeight: 600, margin: 0, color: '#92400e' }}>
                  Action will be created automatically
                </p>
                {caretakerFixedEmailDestination ? (
                  <p style={{ margin: '0.35rem 0 0', fontSize: '0.875rem', color: '#92400e' }}>
                    Email notification will be sent on submission to {caretakerFixedEmailDestination}
                  </p>
                ) : null}
              </div>
            )}
            {showStandaloneComment && (
              <>
                <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  {caretakerYesTriggersFollowUp
                    ? 'Comment'
                    : question.esm_comment_label || esmCommentAlways || esmCommentOnPhoto
                    ? question.esm_comment_label || 'Comment'
                    : caretakerShowCommentFromPhoto || caretakerShowCommentOnYes
                    ? 'Comment (optional)'
                    : isStdIssueRow
                    ? 'Comment'
                    : `Resident-friendly message (for poster PDF)${commentWhen === 'always' || (commentWhen === 'on_no' && isNo) ? ' ' : ''}`}
                  {(commentWhen === 'always' ||
                    (commentWhen === 'on_no' && isNo) ||
                    (commentWhen === 'on_yes' && isYes)) && <span style={{ color: '#ef4444' }}>*</span>}
                </label>
                <textarea
                  className={commentTextareaClassName}
                  id={`comment-${question.id}`}
                  name={`comment-${question.id}`}
                  value={extras.comment || ''}
                  onChange={(e) => setExtras({ comment: e.target.value })}
                  placeholder={
                    question.esm_comment_helper ||
                    (caretakerYesTriggersFollowUp ? 'Add details for the action' : 'e.g. Please ensure the area is kept clear.')
                  }
                  rows={2}
                  style={{
                    ...textareaSurface,
                    width: '100%',
                    padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                    border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                    fontFamily: 'inherit',
                    marginBottom: '0.75rem',
                    minHeight: mobileStackedForm ? 96 : undefined,
                    boxSizing: 'border-box',
                  }}
                />
                {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
                {showCaretakerRecipientDropdown && (
                  <>
                    <label htmlFor={`recipient-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                      Who does this need to go to <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <select
                      id={`recipient-${question.id}`}
                      value={extras.recipient_person_id || ''}
                      onChange={(e) => setExtras({ recipient_person_id: e.target.value })}
                      style={{
                        width: '100%',
                        padding: '0.75rem',
                        border: errorRecipient ? '1px solid #ef4444' : '1px solid #d1d5db',
                        borderRadius: '0.375rem',
                        fontSize: '1rem',
                        backgroundColor: 'white',
                        marginBottom: '0.75rem',
                        minHeight: mobileStackedForm ? 48 : undefined,
                        boxSizing: 'border-box',
                      }}
                    >
                      <option value="">Select recipient…</option>
                      {caretakerRecipientOptions.map((opt) => (
                        <option key={`recipient-${question.id}-${opt.value}`} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {errorRecipient && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorRecipient}</p>}
                  </>
                )}
              </>
            )}
            {showActionBlock && question.action_category && (
              <p style={{ fontSize: '0.875rem', color: '#6b7280', marginTop: '0.5rem', fontStyle: 'italic' }}>
                Action category: {question.action_category}
              </p>
            )}
            {esmShowRecipientDropdown && !question.esm_recipient_on_photo && (
              <>
                <label htmlFor={`esm-recipient-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  {question.esm_recipient_label || 'Email recipient'} <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <select
                  id={`esm-recipient-${question.id}`}
                  value={extras.recipient_person_id || ''}
                  onChange={(e) => setExtras({ recipient_person_id: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    border: errorRecipient ? '1px solid #ef4444' : '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    fontSize: '1rem',
                    backgroundColor: 'white',
                    marginBottom: '0.75rem',
                    minHeight: mobileStackedForm ? 48 : undefined,
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="">Select recipient…</option>
                  {esmRecipientOptions.map((opt) => (
                    <option key={`esm-recipient-${question.id}-${opt.value}`} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {errorRecipient && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorRecipient}</p>}
              </>
            )}
            {esmMissingEmailWarning ? (
              <p style={{ margin: '0.5rem 0 0', fontSize: '0.875rem', color: '#b45309' }}>
                {esmMissingEmailWarning}
              </p>
            ) : null}
            {!showStandaloneComment && showCaretakerRecipientDropdown && (
              <>
                <label htmlFor={`recipient-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  Who does this need to go to <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <select
                  id={`recipient-${question.id}`}
                  value={extras.recipient_person_id || ''}
                  onChange={(e) => setExtras({ recipient_person_id: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    border: errorRecipient ? '1px solid #ef4444' : '1px solid #d1d5db',
                    borderRadius: '0.375rem',
                    fontSize: '1rem',
                    backgroundColor: 'white',
                    marginBottom: '0.75rem',
                    minHeight: mobileStackedForm ? 48 : undefined,
                    boxSizing: 'border-box',
                  }}
                >
                  <option value="">Select recipient…</option>
                  {caretakerRecipientOptions.map((opt) => (
                    <option key={`recipient-${question.id}-${opt.value}`} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {errorRecipient && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorRecipient}</p>}
              </>
            )}
            {showPhotoInYesNoFollowUp ? photoBlock : null}
          </div>
        )}
        {caretakerSimplePhotoCapture && !showPhotoInYesNoFollowUp ? simplePhotoBlock : null}
        {!isNvTemplate &&
          !caretakerAlwaysPhoto &&
          (estateInspectionForm
            ? !esmInspectionQuestion && estatePhotoAllowed && photoBlock
            : !caretakerTemplate &&
              !question.caretaker_recipient_on_yes &&
              !photoWhen &&
              typeIncludesPhoto &&
              photoBlock)}
        {error && typeof error === 'string' && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'graded') {
    const gradingOpts = eq.grading_options?.length ? eq.grading_options : ['A', 'B', 'C', 'D', 'NA']
    const needPhoto = !!eq.nv_graded_require_comment_photo
    const showSingleNvPhoto = isNvTemplate && !!eq.nv_allow_single_photo && !needPhoto
    const needComment = needPhoto || !!eq.nv_graded_require_comment_only
    const hasGrade = value != null && String(value).trim() !== ''
    const showGradedExtras =
      esmInspectionQuestion
        ? false
        : isNvTemplate
        ? needComment && hasGrade
        : isStdConditionRow && needComment
          ? true
          : eq.caretaker_graded_always_extras && needComment && hasGrade
    return (
      <div style={questionWrapStyle}>
        {nvHeading}
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {eq.grading_scheme_name && (
            <span style={{ fontWeight: 400, color: '#6b7280', fontSize: '0.875rem' }}> ({eq.grading_scheme_name})</span>
          )}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        {estateInspectionForm ? <EstateQuestionInstructionBlock question={question} /> : null}
        {buttonGroup(gradingOpts, id)}
        {showGradedExtras && (
          <div style={{ marginTop: '0.75rem', padding: mobileStackedForm ? '1rem' : '0.75rem', background: '#f9fafb', borderRadius: mobileStackedForm ? '0.5rem' : '0.375rem', border: '1px solid #e5e7eb', width: '100%', boxSizing: 'border-box' }}>
            <p style={{ fontWeight: 600, marginBottom: '0.5rem', fontSize: '0.875rem', color: '#374151' }}>
              {needPhoto ? 'Comment and photo' : 'Comment'}
            </p>
            <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Comment{' '}
              {isRequired && hasGrade ? <span style={{ color: '#ef4444' }}>*</span> : null}
            </label>
            <textarea
              className={commentTextareaClassName}
              id={`comment-${question.id}`}
              name={`comment-${question.id}`}
              value={extras.comment || ''}
              onChange={(e) => setExtras({ comment: e.target.value })}
              rows={2}
              style={{
                ...textareaSurface,
                width: '100%',
                padding: mobileStackedForm ? '0.75rem' : '0.5rem',
                border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: mobileStackedForm ? '1rem' : '0.875rem',
                fontFamily: 'inherit',
                marginBottom: needPhoto ? '0.75rem' : 0,
                minHeight: mobileStackedForm ? 96 : undefined,
                boxSizing: 'border-box',
              }}
            />
            {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
            {needPhoto && (
              <PhotoUploadControl
                id={`g-photo-${question.id}`}
                value={capActionPhotoUrls(extras.photo_urls)}
                onChange={(urls) => setExtras({ photo_urls: capActionPhotoUrls(urls) })}
                onPendingLocalPhotoSaved={(urls) =>
                  flushLocalPhotoDraft({ photo_urls: capActionPhotoUrls(urls) })
                }
                onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
                label={`Add photos (up to ${MAX_ACTION_PHOTOS})`}
                multiple
                error={errorPhotos}
                mobileStacked={mobileStackedForm}
              />
            )}
          </div>
        )}
        {showSingleNvPhoto && (
          <div style={{ marginTop: '0.75rem' }}>
            <label htmlFor={`nv-single-photo-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
              Photo (optional, 1 maximum)
            </label>
            <PhotoUploadControl
              id={`nv-single-photo-${question.id}`}
              value={(extras.photo_urls || []).slice(0, 1)}
              onChange={(urls) => setExtras({ photo_urls: urls.slice(0, 1) })}
              onPendingLocalPhotoSaved={(urls) => flushLocalPhotoDraft({ photo_urls: urls.slice(0, 1) })}
              onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
              label="Add photo"
              multiple={false}
              error={errorPhotos}
              mobileStacked={mobileStackedForm}
            />
          </div>
        )}
        {!isNvTemplate &&
          !caretakerAlwaysPhoto &&
          (esmInspectionQuestion
            ? esmDefaultPhotoCommentBlock
            : estateInspectionForm
            ? estatePhotoAllowed && photoBlock
            : !isStdConditionRow && !eq.caretaker_graded_always_extras && photoBlock)}
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'select' || qType === 'single_select') {
    const selectPairs =
      opts.length > 0
        ? normalizeOptionObjects(opts)
        : estateApiCostCodes.length > 0
          ? normalizeOptionObjects(estateApiCostCodes.map(({ value: v, label: lab }) => ({ value: v, label: lab || v })))
          : []
    return (
      <div style={questionWrapStyle}>
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        {esmInspectionQuestion ? <EstateQuestionInstructionBlock question={question} /> : null}
        <select
          id={id}
          name={id}
          value={value ?? ''}
          onChange={(e) => handleChange(e.target.value)}
          style={{
            width: '100%',
            padding: '0.75rem',
            border: error ? '1px solid #ef4444' : '1px solid #d1d5db',
            borderRadius: '0.375rem',
            fontSize: '1rem',
            backgroundColor: 'white',
            minHeight: mobileStackedForm ? 48 : undefined,
            boxSizing: 'border-box',
          }}
        >
          <option value="">Select...</option>
          {selectPairs.map((o) => (
            <option key={`select-${question.id}-${o.value}`} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {!caretakerAlwaysPhoto &&
          (esmInspectionQuestion
            ? esmDefaultPhotoCommentBlock
            : (((!isNvTemplate && !estateInspectionForm) || estatePhotoAllowed) ? photoBlock : null))}
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'rating') {
    const max = 5
    return (
      <div style={questionWrapStyle}>
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        {estateInspectionForm ? <EstateQuestionInstructionBlock question={question} /> : null}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', width: '100%' }}>
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              id={n === 1 ? id : undefined}
              onClick={() => handleChange(n)}
              style={{
                padding: '0.5rem 1rem',
                backgroundColor: value === n ? '#3b82f6' : '#f3f4f6',
                color: value === n ? 'white' : '#374151',
                border: '1px solid #d1d5db',
                borderRadius: '0.375rem',
                cursor: 'pointer',
                fontWeight: value === n ? 600 : 500,
                minHeight: mobileStackedForm ? 48 : undefined,
                flex: mobileStackedForm ? '1 1 56px' : undefined,
              }}
            >
              {n}
            </button>
          ))}
        </div>
        {!caretakerAlwaysPhoto &&
          (esmInspectionQuestion
            ? esmDefaultPhotoCommentBlock
            : (((!isNvTemplate && !estateInspectionForm) || estatePhotoAllowed) ? photoBlock : null))}
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'photo') {
    const urls = parsePhotoAnswer(value).slice(0, 1)
    return (
      <div style={questionWrapStyle}>
        {nvHeading}
        <label htmlFor={`photo-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        <PhotoUploadControl
          id={`photo-${question.id}`}
          value={urls}
          onChange={(next) => handleChange(stringifyPhotos(next.slice(0, 1)))}
          onPendingLocalPhotoSaved={(next) =>
            onPendingLocalPhotoDraftSaved?.({
              target: 'answers',
              questionId: question.id,
              urls: next.slice(0, 1),
            })
          }
          onUploadStatusChange={(uploading) => onPhotoUploadStatusChange?.(question.id, uploading)}
          label="Add photo"
          multiple={false}
          required={isRequired}
          error={errorPhotos || error}
          mobileStacked={mobileStackedForm}
        />
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'long_text') {
    return (
      <div style={questionWrapStyle}>
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {displayPrimaryLabel}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        {estateInspectionForm ? <EstateQuestionInstructionBlock question={question} /> : null}
        <textarea
          className={commentTextareaClassName}
          id={id}
          name={id}
          value={value ?? ''}
          onChange={(e) => handleChange(e.target.value)}
          rows={4}
          style={{
            ...textareaSurface,
            width: '100%',
            padding: '0.75rem',
            border: error ? '1px solid #ef4444' : '1px solid #d1d5db',
            borderRadius: '0.375rem',
            fontSize: '1rem',
            fontFamily: 'inherit',
            minHeight: mobileStackedForm ? 120 : 100,
            boxSizing: 'border-box',
          }}
        />
        {!caretakerAlwaysPhoto &&
          (esmInspectionQuestion
            ? esmDefaultPhotoCommentBlock
            : (((!isNvTemplate && !estateInspectionForm) || estatePhotoAllowed) ? photoBlock : null))}
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'nv_plain_textarea') {
    return (
      <div style={{ marginBottom: '1rem' }}>
        {nvHeading}
        <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151', fontSize: '1rem', lineHeight: 1.45 }}>
          {labelText}
        </label>
        <textarea
          id={id}
          name={id}
          value={value ?? ''}
          onChange={(e) => onChange(question.id, e.target.value)}
          rows={8}
          style={{
            ...NV_TEXTAREA_SURFACE,
            width: '100%',
            padding: '0.75rem',
            border: error ? '1px solid #ef4444' : '1px solid #d1d5db',
            borderRadius: '0.375rem',
            fontSize: '1rem',
            fontFamily: 'inherit',
            minHeight: 160,
            lineHeight: 1.45,
          }}
        />
        {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
      </div>
    )
  }

  if (qType === 'nv_standard') {
    return (
      <div style={{ marginBottom: '1rem' }}>
        {nvHeading}
        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {labelText}
          {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
        </label>
        <WizardInspectionQuestion
          q={question}
          nv={NV_INLINE}
          gradeValue={value}
          ext={extras}
          btnMinH={NV_INLINE.btnMinHeight}
          maxPhotos={1}
          onSelectGrade={(label) => onChange(question.id, label)}
          onComment={(text) => setExtras({ comment: text })}
          onPhotos={(urls) => setExtras({ photo_urls: urls })}
          onPendingLocalPhotoSaved={(urls) =>
            flushLocalPhotoDraft({ photo_urls: urls.slice(0, 1) })
          }
        />
        {errorComment && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorComment}</p>}
        {errorPhotos && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorPhotos}</p>}
      </div>
    )
  }

  if (qType === 'nv_issues_report') {
    return (
      <div style={{ marginBottom: '1rem' }}>
        {nvHeading}
        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {labelText}
        </label>
        <IssuesReportSection
          q={question}
          nv={NV_INLINE}
          ext={extras}
          btnMinH={NV_INLINE.btnMinHeight}
          maxPhotos={3}
          onAnswer={(val) => onChange(question.id, val)}
          onExtras={(updates) => setExtras(updates)}
          onPendingLocalPhotoSaved={(urls) =>
            flushLocalPhotoDraft({ photo_urls: urls.slice(0, 3) })
          }
        />
      </div>
    )
  }

  if (qType === 'nv_q24') {
    const rows = Array.isArray(question.nv_q24_instruction_rows) && question.nv_q24_instruction_rows.length
      ? question.nv_q24_instruction_rows
      : NV_Q24_AIRTABLE_ROWS_188_192
    return (
      <div style={{ marginBottom: '1rem' }}>
        {nvHeading}
        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
          {labelText}
        </label>
        <ol style={{ margin: '0 0 0.75rem 1rem', fontSize: '0.9375rem', color: '#374151' }}>
          {rows.map((line, i) => (
            <li key={i} style={{ marginBottom: 6 }}>{line}</li>
          ))}
        </ol>
        <label htmlFor={`comment-${question.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
          Anything to add? (optional)
        </label>
        <textarea
          id={`comment-${question.id}`}
          value={extras.comment || ''}
          onChange={(e) => setExtras({ comment: e.target.value })}
          rows={3}
          style={{
            ...NV_TEXTAREA_SURFACE,
            width: '100%',
            padding: '0.75rem',
            border: errorComment ? '1px solid #ef4444' : '1px solid #d1d5db',
            borderRadius: '0.375rem',
            fontSize: '1rem',
            fontFamily: 'inherit',
          }}
        />
      </div>
    )
  }

  if (qType === 'nv_q25') {
    return (
      <div style={{ marginBottom: '1rem' }}>
        {nvHeading}
        <SignOffSection
          q={question}
          nv={NV_INLINE}
          ext={extras}
          sec={{ id: question._nv_answer_section_id || question.section_id || 'nv-sec-signoff' }}
          btnMinH={NV_INLINE.btnMinHeight}
          prefillResidentName=""
          handleExtras={(questionId, sectionId, updates) => {
            void sectionId
            onAnswerExtras(questionId, updates)
          }}
          handleAnswer={(questionId, answerValue) => onChange(questionId, answerValue)}
          onPendingLocalPhotoSaved={(urls) => {
            const capped = urls.slice(0, 1)
            flushLocalPhotoDraft({
              paper_form_photo_urls: capped,
              photo_urls: capped,
            })
          }}
        />
        {error && <p style={{ marginTop: 8, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
        {errorPhotos && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{errorPhotos}</p>}
      </div>
    )
  }

  // text and fallback
  return (
    <div style={{ marginBottom: '1rem' }}>
      <label htmlFor={id} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 500, color: '#374151' }}>
        {displayPrimaryLabel}
        {isRequired && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
      </label>
      {estateInspectionForm ? <EstateQuestionInstructionBlock question={question} /> : null}
      <input
        id={id}
        name={id}
        type="text"
        value={value ?? ''}
        onChange={(e) => handleChange(e.target.value)}
        style={{
          width: '100%',
          padding: '0.75rem',
          border: error ? '1px solid #ef4444' : '1px solid #d1d5db',
          borderRadius: '0.375rem',
          fontSize: '1rem',
        }}
      />
      {!caretakerAlwaysPhoto &&
        (esmInspectionQuestion
          ? esmDefaultPhotoCommentBlock
          : (((!isNvTemplate && !estateInspectionForm) || estatePhotoAllowed) ? photoBlock : null))}
      {error && <p style={{ marginTop: 4, fontSize: '0.875rem', color: '#ef4444' }}>{error}</p>}
    </div>
  )
}

export default function NewInspectionForm({ initialBlocks = [] }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user } = useUser()
  const [isMobile, setIsMobile] = useState(false)
  const templateIdFromUrl = String(searchParams?.get('template_id') || '').trim()
  const draftIdFromUrl = String(searchParams?.get('draft_id') || '').trim()
  const walkaboutFromUrl = searchParams.get('walkabout') === '1'
  const effectiveLockedTemplateId = walkaboutFromUrl
    ? ESTATE_WALKABOUT_TEMPLATE_ID
    : templateIdFromUrl
  const debugTemplateVersion =
    process.env.NODE_ENV === 'development' && searchParams?.get('debug') === '1'
  const isTemplateLocked = !!effectiveLockedTemplateId
  const [apiPayload, setApiPayload] = useState({ templates: [] })
  const blocks = Array.isArray(initialBlocks) ? initialBlocks : []
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [templateId, setTemplateId] = useState('')
  const [postgresBlockId, setPostgresBlockId] = useState('')
  const [retiredBlockNotice, setRetiredBlockNotice] = useState('')
  const [groundsSites, setGroundsSites] = useState([])
  const [groundsSitesStatus, setGroundsSitesStatus] = useState('idle')

  /** Active blocks = live location list (estates not used in UI yet). */
  const locationBlocks = useMemo(
    () => blocks.filter((b) => b == null || b.active !== false),
    [blocks]
  )

  useEffect(() => {
    if (!postgresBlockId) return
    if (String(postgresBlockId).startsWith('gm:')) return
    const notice = retiredBlockResumeNotice(postgresBlockId, locationBlocks)
    if (!notice) return
    if (locationBlocks.length > 0) setRetiredBlockNotice(notice)
    setPostgresBlockId('')
  }, [postgresBlockId, locationBlocks])
  const [location, setLocation] = useState('')
  const [description, setDescription] = useState('')
  const [answers, setAnswers] = useState({})
  const [answerExtras, setAnswerExtras] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const [submitWarning, setSubmitWarning] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [validationErrors, setValidationErrors] = useState({})
  const [startingWizard, setStartingWizard] = useState(false)
  const [lastDraftPostResponse, setLastDraftPostResponse] = useState(null)
  const [expandedByQuestionId, setExpandedByQuestionId] = useState({})
  const [peopleOptions, setPeopleOptions] = useState([])
  const [showEstateFormGuidance, setShowEstateFormGuidance] = useState(false)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  )
  const [offlineDraftId, setOfflineDraftId] = useState('')
  const [offlineDrafts, setOfflineDrafts] = useState([])
  const [walkaboutResumeDraft, setWalkaboutResumeDraft] = useState(null)
  const [submitSuccessMessage, setSubmitSuccessMessage] = useState('')
  const [draftStorageWarning, setDraftStorageWarning] = useState('')
  const [viewerAccess, setViewerAccess] = useState({ accessMessage: null, jobTitle: null })
  const [activePhotoUploads, setActivePhotoUploads] = useState({})
  const [dismissedDraftIds, setDismissedDraftIds] = useState([])
  const [resumeDraftPrompt, setResumeDraftPrompt] = useState(null)
  // Gate for the "inspection-draft" autosave: disabled while the resume prompt
  // is open (or was dismissed with Escape) so the saved draft is not overwritten
  // by the empty form. Re-enabled on Resume/Discard, or once the form actually
  // changes from the baseline captured when the prompt was dismissed.
  const resumeDraftAutosaveRef = useRef({ enabled: false, baseline: '' })
  // After the open device draft is deleted: ignore the payload still on screen,
  // then ignore the blank form until the officer enters new information.
  const autosaveHoldRef = useRef(false)
  const draftWriteGenerationRef = useRef(0)
  // Once the user has resumed, discarded, or dismissed the prompt, never
  // re-open it for this mounted session (the draft then mirrors the live form).
  const resumeDraftPromptResolvedRef = useRef(false)
  const [inspectionStartTime, setInspectionStartTime] = useState(() => toDatetimeLocalValue())
  const [inspectionEndTime, setInspectionEndTime] = useState('')
  const [caretakerInspectionMode, setCaretakerInspectionMode] = useState(CARETAKER_INSPECTION_MODE_FULL)
  const [caretakerSpecificSectionId, setCaretakerSpecificSectionId] = useState('')
  const [caretakerGuidedView, setCaretakerGuidedView] = useState(false)
  const caretakerSectionRefs = useRef({})
  const caretakerQuestionRefs = useRef({})
  const submitCompletedRef = useRef(false)
  const [caretakerMobileStep, setCaretakerMobileStep] = useState(0)
  const caretakerQuestionCardRef = useRef(null)
  const selectedBlockName = useMemo(() => {
    if (!postgresBlockId) return ''
    const block = locationBlocks.find((b) => String(b?.id) === String(postgresBlockId))
    if (block?.name) return String(block.name).trim()
    const site = groundsSites.find((item) => String(item?.id) === String(postgresBlockId))
    return String(site?.siteName || '').trim()
  }, [groundsSites, locationBlocks, postgresBlockId])

  useEffect(() => {
    let cancelled = false
    async function loadPeople() {
      if (!isBrowserOnline()) return
      try {
        const options = await loadIssueRecipientPeople(safeFetch)
        if (!cancelled) setPeopleOptions(options)
      } catch {
        /* ignore */
      }
    }
    loadPeople()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const isNVTemplate = (t) => {
    if (!t) return false
    const key = String(t.template_key ?? '').toLowerCase().trim()
    const name = String(t.name || '').toLowerCase().trim()
    return key === 'nv' || key === 'neighbourhood_voice' || name.includes('neighbourhood voice') || name.includes('neighbourhood voices')
  }

  const startWizard = async () => {
    if (!templateId || !selectedTemplate) return
    if (!isBrowserOnline()) {
      setSubmitError('Waiting for internet connection to start the wizard.')
      return
    }
    if (locationRequiredForSelectedTemplate && !postgresBlockId.trim()) {
      setValidationErrors((prev) => ({ ...prev, block_id: 'Please select a location' }))
      setSubmitError('Please select a location')
      return
    }
    setStartingWizard(true)
    setSubmitError(null)
    try {
      const res = await fetch('/api/inspections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          template_id: templateId,
          draft: true,
          title: selectedTemplate.name || 'Neighbourhood Voice Inspection',
          location: location.trim() || undefined,
          description: description.trim() || undefined,
          estate_id: undefined,
          block_id: postgresBlockId.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSubmitError(data?.error || data?.details || `Request failed (${res.status})`)
        return
      }
      if (debugTemplateVersion) {
        setLastDraftPostResponse(data)
        logInspectionTemplateDebug({ source: 'POST /api/inspections draft=true', body: data })
      }
      const inspectionId = data.inspectionId ?? data.id
      if (inspectionId) router.push(`/inspections/${inspectionId}/wizard`)
      else setSubmitError('No inspection ID returned')
    } catch (err) {
      setSubmitError(err?.message || 'Failed to start wizard')
    } finally {
      setStartingWizard(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    function applyTemplatesPayload(templatesData) {
      const templateList = templatesData.templates || []
      applyNeighbourhoodVoicePatchesToList(templateList)
      for (const t of templateList) {
        applyTemplateDisplayPatches(t)
      }
      setApiPayload(templatesData)
      const list = templatesData.templates || []
      // This effect only re-runs on `effectiveLockedTemplateId` changes, so its
      // closure holds a stale `templateId`; the current selection must be read
      // via the functional update or a draft-preselected template would be
      // clobbered by the list default. While an unresolved resume draft exists,
      // prefer its template so the resume prompt is not orphaned by `list[0]`.
      const defaultTemplateIdFor = (current) => {
        if (current) return current
        if (!resumeDraftPromptResolvedRef.current) {
          const draftTemplateId = getDraftTemplateId(readInspectionResumeDraft())
          if (draftTemplateId && list.some((t) => t.id === draftTemplateId)) {
            return draftTemplateId
          }
        }
        return list[0].id
      }
      if (list.length > 0) {
        if (effectiveLockedTemplateId) {
          const hasRequestedTemplate = list.some((t) => t.id === effectiveLockedTemplateId)
          if (hasRequestedTemplate) setTemplateId(effectiveLockedTemplateId)
          else setTemplateId(defaultTemplateIdFor)
        } else {
          setTemplateId(defaultTemplateIdFor)
        }
      } else {
        setTemplateId(effectiveLockedTemplateId || '')
      }
    }

    async function load() {
      if (!isBrowserOnline()) {
        const cached = readCachedTemplatesPayload()
        if (!cancelled) {
          if (cached?.templates?.length) {
            applyTemplatesPayload(cached)
            setLoadError(null)
          } else {
            setLoadError(null)
          }
          setLoading(false)
        }
        return
      }

      try {
        let templatesRes = await safeFetch(`/api/templates?t=${Date.now()}`, {
          credentials: 'include',
          cache: 'no-store',
        })
        if (!templatesRes) {
          const cached = readCachedTemplatesPayload()
          if (cached?.templates?.length) {
            if (!cancelled) {
              applyTemplatesPayload(cached)
              setLoadError(null)
            }
          } else if (!cancelled) {
            setLoadError('Templates could not be loaded while offline.')
          }
          return
        }
        if (!templatesRes.ok) {
          templatesRes = await safeFetch(`/api/templates?t=${Date.now()}&retry=1`, {
            credentials: 'include',
            cache: 'no-store',
          })
        }

        if (!templatesRes?.ok) {
          const body = await templatesRes?.json().catch(() => ({}))
          const status = templatesRes?.status || 0
          const isAirtableAuth = status === 401 || body?.diagnostics?.airtable_status_code === 401
          const cached = readCachedTemplatesPayload()
          if (cached?.templates?.length) {
            if (!cancelled) {
              applyTemplatesPayload(cached)
              setLoadError(null)
            }
            return
          }
          if (isAirtableAuth) {
            throw new Error('Templates could not be loaded. Please contact support if this continues.')
          }
          throw new Error(
            status === 503
              ? 'Templates are not available yet. Please try again later.'
              : 'Templates could not be loaded. Please try again.'
          )
        }

        const templatesData = await templatesRes.json()
        writeCachedTemplatesPayload(templatesData)
        if (!cancelled) {
          applyTemplatesPayload(templatesData)
          setLoadError(null)
        }
      } catch (err) {
        if (!cancelled) {
          const cached = readCachedTemplatesPayload()
          if (cached?.templates?.length) {
            applyTemplatesPayload(cached)
            setLoadError(null)
          } else {
            if (process.env.NODE_ENV === 'development') {
              console.warn('[NewInspectionForm] load templates', err)
            }
            setLoadError(err instanceof Error ? err.message : 'Templates could not be loaded.')
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [effectiveLockedTemplateId])

  useEffect(() => {
    let cancelled = false
    fetch('/api/auth/me', { cache: 'no-store', credentials: 'include' })
      .then((r) => (r.ok ? r.json() : {}))
      .then((me) => {
        if (cancelled) return
        setViewerAccess({
          accessMessage: me?.roleUi?.accessMessage || null,
          jobTitle: me?.jobTitle || me?.roleUi?.jobTitle || null,
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const templates = apiPayload.templates || []
  const selectedTemplate = useMemo(() => templates.find((t) => t.id === templateId), [templates, templateId])
  const isWalkaboutFormActive =
    templateId === ESTATE_WALKABOUT_TEMPLATE_ID || isEstateWalkaboutTemplate(selectedTemplate)
  const requestedTemplateId = effectiveLockedTemplateId || templateId
  const formPermissionBlocked = Boolean(
    !loading && requestedTemplateId && !templates.some((t) => t.id === requestedTemplateId)
  )
  const formPermissionBlockedMessage = viewerAccess.accessMessage || FORM_NOT_PERMITTED_MESSAGE
  const locationRequiredForSelectedTemplate = Boolean(
    selectedTemplate &&
      !isNVTemplate(selectedTemplate) &&
      (isCaretakerTemplate(selectedTemplate) ||
        isEsmInspectionFormTemplate(selectedTemplate) ||
        isGroundsMaintenanceTemplate(selectedTemplate))
  )
  const estateInspectionForm = Boolean(selectedTemplate && isEstateInspectionFormTemplate(selectedTemplate))
  const esmInspectionForm = Boolean(selectedTemplate && isEsmInspectionFormTemplate(selectedTemplate))
  const estateInspectionFormV2 = Boolean(selectedTemplate && isEstateInspectionFormV2Template(selectedTemplate))
  const mobileStackedInspectionForm = Boolean(
    isMobile &&
      selectedTemplate &&
      !isNVTemplate(selectedTemplate) &&
      (isCaretakerTemplate(selectedTemplate) || isEsmInspectionFormTemplate(selectedTemplate))
  )
  const showInspectionTimingFields = Boolean(selectedTemplate && !isNVTemplate(selectedTemplate))
  const inspectionDurationLabel = showInspectionTimingFields
    ? getInspectionDurationLabel(inspectionStartTime, inspectionEndTime)
    : ''
  const lightCommentTextareaForTemplate = Boolean(
    selectedTemplate &&
      !isNVTemplate(selectedTemplate) &&
      (isCaretakerTemplate(selectedTemplate) ||
        isEsmInspectionFormTemplate(selectedTemplate) ||
        isGroundsMaintenanceTemplate(selectedTemplate))
  )
  const groundsMaintenanceForm = Boolean(selectedTemplate && isGroundsMaintenanceTemplate(selectedTemplate))
  const formLocations = groundsMaintenanceForm ? groundsSites : locationBlocks
  useEffect(() => {
    if (!groundsMaintenanceForm) return undefined
    let cancelled = false
    setGroundsSitesStatus('loading')
    fetch('/api/grounds-maintenance-sites', { credentials: 'include' })
      .then((response) => response.json().then((data) => ({ ok: response.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return
        if (!ok) {
          setGroundsSites([])
          setGroundsSitesStatus('error')
          return
        }
        setGroundsSites(Array.isArray(data?.sites) ? data.sites : [])
        setGroundsSitesStatus('ready')
      })
      .catch(() => {
        if (!cancelled) {
          setGroundsSites([])
          setGroundsSitesStatus('error')
        }
      })
    return () => {
      cancelled = true
    }
  }, [groundsMaintenanceForm])
  useEffect(() => {
    if (!postgresBlockId) return
    if (
      groundsMaintenanceForm &&
      String(postgresBlockId).startsWith('gm:') &&
      groundsSitesStatus !== 'ready' &&
      groundsSitesStatus !== 'error'
    ) {
      return
    }
    const stillValid = formLocations.some((item) => String(item?.id) === String(postgresBlockId))
    if (!stillValid) setPostgresBlockId('')
  }, [formLocations, groundsMaintenanceForm, groundsSitesStatus, postgresBlockId])
  const hasActivePhotoUploads = useMemo(
    () => Object.values(activePhotoUploads).some(Boolean),
    [activePhotoUploads]
  )
  const handlePhotoUploadStatusChange = (questionId, uploading) => {
    if (!questionId) return
    setActivePhotoUploads((prev) => {
      if (uploading) {
        if (prev[questionId]) return prev
        return { ...prev, [questionId]: true }
      }
      if (!prev[questionId]) return prev
      const next = { ...prev }
      delete next[questionId]
      return next
    })
  }
  const inspectionRenderSections = useMemo(() => {
    if (!selectedTemplate) return []
    if (isEstateInspectionFormTemplate(selectedTemplate) && !isEsmInspectionFormTemplate(selectedTemplate)) {
      return buildEstateInspectionFormSections(selectedTemplate)
    }
    return getSectionsWithOrderedQuestions(selectedTemplate)
  }, [selectedTemplate])
  const isCaretakerForm = Boolean(
    selectedTemplate && isCaretakerTemplate(selectedTemplate) && !isNVTemplate(selectedTemplate)
  )
  const caretakerSectionOptions = useMemo(
    () => (isCaretakerForm ? getCaretakerSectionOptions(inspectionRenderSections) : []),
    [isCaretakerForm, inspectionRenderSections]
  )
  const caretakerSpecificTaskScope = useMemo(
    () => resolveCaretakerSpecificTaskSelection(caretakerSpecificSectionId, inspectionRenderSections),
    [caretakerSpecificSectionId, inspectionRenderSections]
  )
  const caretakerSectionsToRender = useMemo(() => {
    if (!isCaretakerForm || caretakerInspectionMode !== CARETAKER_INSPECTION_MODE_SPECIFIC) {
      return inspectionRenderSections
    }
    if (!caretakerSpecificTaskScope?.sectionId) return []
    const section = inspectionRenderSections.find(
      (s) => String(s.id) === String(caretakerSpecificTaskScope.sectionId)
    )
    if (!section) return []
    if (!caretakerSpecificTaskScope.questionId) return [section]
    const questions = (section.questions || []).filter(
      (q) => String(q.id) === String(caretakerSpecificTaskScope.questionId)
    )
    return [{ ...section, questions }]
  }, [
    isCaretakerForm,
    caretakerInspectionMode,
    caretakerSpecificTaskScope,
    inspectionRenderSections,
  ])
  const matchingCaretakerDrafts = useMemo(() => {
    if (!isCaretakerForm || !templateId) return []
    const currentLocationLabel = selectedBlockName || location.trim()
    return offlineDrafts.filter((draft) => {
      if (!draft?.id || draft.id === offlineDraftId || dismissedDraftIds.includes(draft.id)) return false
      const payload = draft.payload || {}
      return (
        hasInspectionDraftContent({ submitBody: payload.submitBody || {} }) &&
        caretakerDraftMatchesContext(draft, {
          templateId,
          blockId: postgresBlockId,
          locationLabel: currentLocationLabel,
        })
      )
    }).sort(sortDraftsByMostRecent)
  }, [
    dismissedDraftIds,
    isCaretakerForm,
    location,
    offlineDraftId,
    offlineDrafts,
    postgresBlockId,
    selectedBlockName,
    templateId,
  ])
  const getCaretakerDraftDisplayLocation = useCallback(
    (draft) => {
      const explicitLocation = getDraftLocationLabel(draft)
      if (explicitLocation) return explicitLocation
      const draftBlockId = getDraftBlockId(draft)
      if (!draftBlockId) return ''
      const block = locationBlocks.find((item) => String(item?.id) === String(draftBlockId))
      return String(block?.name || '').trim()
    },
    [locationBlocks]
  )
  const discardCaretakerDraft = useCallback((draftId) => {
    if (!draftId) return
    setOfflineDrafts(removeOfflineInspectionDraft(draftId))
    setDismissedDraftIds((prev) => [...new Set([...prev, draftId])])
  }, [])

  const estateChecklistIndexByQid = useMemo(
    () =>
      estateInspectionForm && selectedTemplate
        ? estateInspectionFormV2
          ? new Map()
          : buildEstateInspectionChecklistQuestionIndexMap({
              ...selectedTemplate,
              sections: inspectionRenderSections,
            })
        : new Map(),
    [estateInspectionForm, estateInspectionFormV2, selectedTemplate, inspectionRenderSections]
  )

  const liveFormTemplateSummary = useMemo(() => {
    if (!selectedTemplate) return null
    return summarizeTemplateSnapshotForDebug({
      ...selectedTemplate,
      sections: inspectionRenderSections,
    })
  }, [selectedTemplate, inspectionRenderSections])
  const showBestPracticeGuide = !!selectedTemplate
  const currentSubmitBody = useMemo(() => {
    const packedAnswerExtras =
      isCaretakerTemplate(selectedTemplate) && !isNVTemplate(selectedTemplate)
        ? Object.fromEntries(
            Object.entries(answerExtras || {}).map(([questionId, extras]) => [
              questionId,
              {
                ...extras,
                notes: packNvWizardExtras(extras),
              },
            ])
          )
        : answerExtras
    const caretakerScopeFields = isCaretakerForm
      ? {
          caretaker_inspection_mode: caretakerInspectionMode,
          ...(caretakerInspectionMode === CARETAKER_INSPECTION_MODE_SPECIFIC && caretakerSpecificTaskScope?.sectionId
            ? {
                caretaker_specific_section_id: caretakerSpecificTaskScope.sectionId,
                caretaker_specific_section_title: caretakerSpecificTaskScope.sectionTitle,
                ...(caretakerSpecificTaskScope.scopeTitle
                  ? { caretaker_specific_scope_title: caretakerSpecificTaskScope.scopeTitle }
                  : {}),
                ...(caretakerSpecificTaskScope.questionId
                  ? { caretaker_specific_question_id: caretakerSpecificTaskScope.questionId }
                  : {}),
              }
            : {}),
        }
      : {}
    return {
      template_id: templateId,
      estate_id: undefined,
      block_id: groundsMaintenanceForm ? undefined : postgresBlockId.trim() || undefined,
      gm_site_id: groundsMaintenanceForm ? postgresBlockId.trim() || undefined : undefined,
      location: location.trim() || undefined,
      description: isCaretakerForm
        ? encodeCaretakerScopeInDescription(description, {
            mode: caretakerInspectionMode,
            sectionId: caretakerSpecificTaskScope?.sectionId || '',
            sectionTitle: caretakerSpecificTaskScope?.sectionTitle || '',
            scopeTitle: caretakerSpecificTaskScope?.scopeTitle || undefined,
            questionId: caretakerSpecificTaskScope?.questionId || undefined,
          })
        : description.trim() || undefined,
      answers,
      answer_extras: packedAnswerExtras,
      ...caretakerScopeFields,
      ...(showInspectionTimingFields
        ? {
            inspection_start_time: datetimeLocalToIso(inspectionStartTime),
            inspection_end_time: datetimeLocalToIso(inspectionEndTime),
          }
        : {}),
    }
  }, [
    templateId,
    postgresBlockId,
    groundsMaintenanceForm,
    location,
    description,
    answers,
    answerExtras,
    selectedTemplate,
    isCaretakerForm,
    caretakerInspectionMode,
    caretakerSpecificTaskScope,
    showInspectionTimingFields,
    inspectionStartTime,
    inspectionEndTime,
  ])
  const currentDraftPayload = useMemo(
    () => ({
      formType: selectedTemplate?.name || selectedTemplate?.template_key || templateId || 'Inspection',
      templateId,
      templateName: selectedTemplate?.name || selectedTemplate?.template_name || '',
      blockId: postgresBlockId.trim() || '',
      locationLabel: selectedBlockName || location.trim(),
      location: location.trim(),
      description: description.trim(),
      userEmail: user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || '',
      submitBody: currentSubmitBody,
      caretakerInspectionMode,
      caretakerSpecificSectionId,
    }),
    [
      selectedTemplate,
      templateId,
      postgresBlockId,
      selectedBlockName,
      location,
      description,
      user,
      currentSubmitBody,
      caretakerInspectionMode,
      caretakerSpecificSectionId,
    ]
  )

  useEffect(() => {
    if (
      !isCaretakerForm ||
      caretakerInspectionMode !== CARETAKER_INSPECTION_MODE_SPECIFIC ||
      !caretakerSpecificTaskScope?.sectionId
    ) {
      return undefined
    }
    const timer = window.setTimeout(() => {
      if (caretakerSpecificTaskScope.questionId) {
        const el = caretakerQuestionRefs.current[caretakerSpecificTaskScope.questionId]
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
        return
      }
      const el = caretakerSectionRefs.current[caretakerSpecificTaskScope.sectionId]
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [isCaretakerForm, caretakerInspectionMode, caretakerSpecificTaskScope])

  useEffect(() => {
    const updateOnlineStatus = () => setIsOnline(isBrowserOnline())
    updateOnlineStatus()
    const drafts = readOfflineInspectionDrafts()
    setOfflineDrafts(drafts)
    if (!templateId && drafts[0]?.payload?.templateId) {
      setTemplateId(drafts[0].payload.templateId)
    }
    window.addEventListener('online', updateOnlineStatus)
    window.addEventListener('offline', updateOnlineStatus)
    return () => {
      window.removeEventListener('online', updateOnlineStatus)
      window.removeEventListener('offline', updateOnlineStatus)
    }
  }, [])

  useEffect(() => {
    if (!draftIdFromUrl) {
      if (walkaboutResumeDraft) setWalkaboutResumeDraft(null)
      return
    }
    if (walkaboutResumeDraft?.id === draftIdFromUrl) return
    const listed = (Array.isArray(offlineDrafts) ? offlineDrafts : []).find(
      (item) => item?.id === draftIdFromUrl
    )
    const stored =
      listed || readOfflineInspectionDrafts().find((item) => item?.id === draftIdFromUrl)
    if (!stored || !isWalkaboutOfflineDraft(stored)) return
    if (!draftHasOfficerProgress(stored.payload || {})) return
    rememberActiveOfflineDraftId(stored.id)
    setOfflineDraftId(stored.id)
    setTemplateId(ESTATE_WALKABOUT_TEMPLATE_ID)
    setWalkaboutResumeDraft(stored)
  }, [draftIdFromUrl, offlineDrafts, walkaboutResumeDraft])

  useEffect(() => {
    if (resumeDraftPromptResolvedRef.current) return
    const draft = readInspectionResumeDraft()
    const draftTemplateId =
      draft?.payload?.submitBody?.template_id || draft?.payload?.templateId || ''
    const activeTemplateId = templateId || effectiveLockedTemplateId
    const conflictsWithLockedTemplate =
      !!effectiveLockedTemplateId && !!draftTemplateId && draftTemplateId !== effectiveLockedTemplateId
    const conflictsWithSelectedTemplate =
      !!templateId && !!draftTemplateId && draftTemplateId !== templateId
    const matchesCurrentContext = caretakerDraftMatchesContext(draft, {
      templateId: activeTemplateId,
      blockId: postgresBlockId,
      locationLabel: selectedBlockName || location.trim(),
    })
    if (
      draft &&
      resumeDraftHasMeaningfulContent(draft.payload) &&
      !conflictsWithLockedTemplate &&
      !conflictsWithSelectedTemplate &&
      matchesCurrentContext
    ) {
      setResumeDraftPrompt((current) => (current?.savedAt === draft.savedAt ? current : draft))
    } else {
      // Suppress *opening* only. Never auto-close an open prompt: programmatic
      // changes (e.g. the template default applied when templates load) must
      // not resolve it on the user's behalf — only Resume/Discard/Escape do.
      resumeDraftAutosaveRef.current.enabled = true
    }
  }, [effectiveLockedTemplateId, location, postgresBlockId, selectedBlockName, templateId])

  const noteDraftSaveResult = useCallback((saved) => {
    setDraftStorageWarning(saved ? '' : OFFLINE_DRAFT_STORAGE_FULL_MESSAGE)
  }, [])

  const currentDraftPayloadRef = useRef(currentDraftPayload)
  const offlineDraftIdRef = useRef(offlineDraftId)
  const selectedBlockNameRef = useRef(selectedBlockName)

  useEffect(() => {
    currentDraftPayloadRef.current = currentDraftPayload
  }, [currentDraftPayload])

  useEffect(() => {
    offlineDraftIdRef.current = offlineDraftId
  }, [offlineDraftId])

  useEffect(() => {
    selectedBlockNameRef.current = selectedBlockName
  }, [selectedBlockName])

  const flushDraftAfterLocalPhoto = useCallback(
    (update) => {
      if (isWalkaboutFormActive) return
      if (autosaveHoldRef.current) return
      if (submitCompletedRef.current || submitSuccessMessage) return

      const base = currentDraftPayloadRef.current
      let submitBody = base.submitBody || {}
      if (update?.target === 'answer_extras') {
        submitBody = mergeAnswerExtrasPatch(submitBody, update.questionId, update.patch || {})
      } else if (update?.target === 'answers') {
        submitBody = mergeAnswerQuestionPhotoUrls(submitBody, update.questionId, update.urls || [])
      }

      const payload = { ...base, submitBody }
      const { saved, offlineDraftId: nextId, drafts } = flushInspectionDraftPayloadToLocalStorage({
        payload,
        offlineDraftId: offlineDraftIdRef.current,
        locationLabel: selectedBlockNameRef.current || base.locationLabel || base.location || '',
      })

      if (nextId && nextId !== offlineDraftIdRef.current) {
        offlineDraftIdRef.current = nextId
        setOfflineDraftId(nextId)
      }
      if (Array.isArray(drafts) && drafts.length) {
        setOfflineDrafts(drafts)
      }
      noteDraftSaveResult(saved)
    },
    [isWalkaboutFormActive, noteDraftSaveResult, submitSuccessMessage]
  )

  useEffect(() => {
    if (!submitSuccessMessage) return undefined
    const timer = window.setTimeout(() => setSubmitSuccessMessage(''), 5000)
    return () => window.clearTimeout(timer)
  }, [submitSuccessMessage])

  useEffect(() => {
    if (isWalkaboutFormActive) return undefined
    const previousHold = autosaveHoldRef.current
    const nextHold = nextDraftAutosaveHold(previousHold, draftHasOfficerProgress(currentDraftPayload))
    if (previousHold === 'until-edit' && nextHold === false) {
      resumeDraftAutosaveRef.current.enabled = true
    }
    autosaveHoldRef.current = nextHold
    if (nextHold) return undefined
    if (!draftHasOfficerProgress(currentDraftPayload)) return undefined
    if (submitCompletedRef.current || submitSuccessMessage) return undefined
    const generation = draftWriteGenerationRef.current
    const timer = window.setTimeout(() => {
      if (cancelledStaleDraftWrite(generation, draftWriteGenerationRef.current)) return
      if (autosaveHoldRef.current) return
      try {
        const id = offlineDraftId || createOfflineDraftId()
        if (!offlineDraftId) setOfflineDraftId(id)
        const { drafts: next, saved } = upsertOfflineInspectionDraft({
          id,
          label: currentDraftPayload.templateName || currentDraftPayload.formType,
          payload: currentDraftPayload,
        })
        setOfflineDrafts(next)
        noteDraftSaveResult(saved)
      } catch {
        noteDraftSaveResult(false)
      }
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [
    isWalkaboutFormActive,
    offlineDraftId,
    currentDraftPayload,
    noteDraftSaveResult,
    submitSuccessMessage,
  ])

  // Debounced autosave of the resume draft ("inspection-draft" localStorage key).
  useEffect(() => {
    if (isWalkaboutFormActive) return undefined
    if (autosaveHoldRef.current) return undefined
    if (resumeDraftPrompt) return undefined
    if (submitCompletedRef.current || submitSuccessMessage) return undefined
    if (!resumeDraftHasMeaningfulContent(currentDraftPayload)) return undefined
    if (!resumeDraftAutosaveRef.current.enabled) {
      if (JSON.stringify(currentSubmitBody) === resumeDraftAutosaveRef.current.baseline) {
        return undefined
      }
      resumeDraftAutosaveRef.current.enabled = true
    }
    const generation = draftWriteGenerationRef.current
    const timer = window.setTimeout(() => {
      if (cancelledStaleDraftWrite(generation, draftWriteGenerationRef.current)) return
      if (autosaveHoldRef.current) return
      writeInspectionResumeDraft({
        ...currentDraftPayload,
        locationLabel: selectedBlockName || currentDraftPayload.location || '',
        offlineDraftId,
      })
    }, 800)
    return () => window.clearTimeout(timer)
  }, [
    isWalkaboutFormActive,
    resumeDraftPrompt,
    submitSuccessMessage,
    currentDraftPayload,
    currentSubmitBody,
    selectedBlockName,
    offlineDraftId,
  ])

  const saveCurrentOfflineDraft = useCallback(() => {
    if (isWalkaboutFormActive) return { id: offlineDraftId || '', saved: false }
    if (autosaveHoldRef.current) return { id: '', saved: false }
    if (!draftHasOfficerProgress(currentDraftPayload)) return { id: offlineDraftId || '', saved: false }
    try {
      const id = offlineDraftId || createOfflineDraftId()
      if (!offlineDraftId) setOfflineDraftId(id)
      const { drafts: next, saved } = upsertOfflineInspectionDraft({
        id,
        label: currentDraftPayload.templateName || currentDraftPayload.formType,
        payload: currentDraftPayload,
      })
      setOfflineDrafts(next)
      noteDraftSaveResult(saved)
      return { id, saved: saved === true }
    } catch {
      noteDraftSaveResult(false)
      return { id: offlineDraftId || '', saved: false }
    }
  }, [isWalkaboutFormActive, currentDraftPayload, offlineDraftId, noteDraftSaveResult])

  const handleFailedInspectionSave = useCallback(
    (res, data) => {
      const savedLocally = saveCurrentOfflineDraft()?.saved === true
      setSubmitError(
        formatInspectionSaveFailureMessage({
          status: res?.status,
          serverError: data?.error || data?.details,
          savedLocally,
        })
      )
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    },
    [saveCurrentOfflineDraft]
  )

  useEffect(() => {
    const hasDraftContent = hasInspectionDraftContent(currentDraftPayload)
    if (!isCaretakerForm || !hasDraftContent || submitSuccessMessage) return undefined

    const flushDraft = () => {
      if (submitCompletedRef.current) return
      saveCurrentOfflineDraft()
    }
    const handleBeforeUnload = (event) => {
      flushDraft()
      event.preventDefault()
      event.returnValue = ''
      return ''
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDraft()
    }

    window.addEventListener('pagehide', flushDraft)
    window.addEventListener('beforeunload', handleBeforeUnload)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', flushDraft)
      window.removeEventListener('beforeunload', handleBeforeUnload)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [currentDraftPayload, isCaretakerForm, saveCurrentOfflineDraft, submitSuccessMessage])

  const resetOpenInspectionForm = () => {
    offlineDraftIdRef.current = ''
    setOfflineDraftId('')
    setPostgresBlockId('')
    setLocation('')
    setDescription('')
    setAnswers({})
    setAnswerExtras({})
    setSubmitError(null)
    setSubmitWarning(null)
    setValidationErrors({})
    setExpandedByQuestionId({})
    setCaretakerInspectionMode(CARETAKER_INSPECTION_MODE_FULL)
    setCaretakerSpecificSectionId('')
    setCaretakerGuidedView(false)
    setCaretakerMobileStep(0)
    setInspectionStartTime(toDatetimeLocalValue())
    setInspectionEndTime('')
    setWalkaboutResumeDraft(null)
    if (!isTemplateLocked) setTemplateId('')
    setResumeDraftPrompt(null)
    resumeDraftPromptResolvedRef.current = true
    resumeDraftAutosaveRef.current = { enabled: false, baseline: '' }
  }

  const handleDeleteDeviceDraft = (draft) => {
    if (!draft?.id) return
    const wasOpen = draft.id === (offlineDraftIdRef.current || offlineDraftId)
    if (wasOpen) {
      draftWriteGenerationRef.current += 1
      autosaveHoldRef.current = 'until-blank'
      offlineDraftIdRef.current = ''
    }
    const { drafts } = deleteDeviceInspectionDraft(draft.id, { forceClearResume: wasOpen })
    setOfflineDrafts(drafts)
    setDismissedDraftIds((prev) => [...new Set([...prev, draft.id])])
    if (walkaboutResumeDraft?.id === draft.id) setWalkaboutResumeDraft(null)
    if (
      resumeDraftPrompt?.payload?.offlineDraftId === draft.id ||
      (wasOpen && resumeDraftPrompt)
    ) {
      setResumeDraftPrompt(null)
      resumeDraftPromptResolvedRef.current = true
    }
    if (wasOpen) resetOpenInspectionForm()
  }

  const applyInspectionDraftPayload = (payload) => {
    const body = payload.submitBody || {}
    const parsedScope = parseCaretakerScopeFromDescription(body.description || payload.description || '')
    setTemplateId(body.template_id || payload.templateId || '')
    setPostgresBlockId(body.gm_site_id || body.block_id || payload.blockId || '')
    setLocation(body.location || payload.location || '')
    setDescription(parsedScope.userDescription)
    setCaretakerInspectionMode(
      body.caretaker_inspection_mode ||
        payload.caretakerInspectionMode ||
        parsedScope.mode ||
        CARETAKER_INSPECTION_MODE_FULL
    )
    setCaretakerSpecificSectionId(
      caretakerSpecificTaskSelectionIdFromScope(parsedScope) ||
        payload.caretakerSpecificSectionId ||
        (body.caretaker_specific_question_id
          ? `stq:${body.caretaker_specific_question_id}`
          : '') ||
        body.caretaker_specific_section_id ||
        parsedScope.sectionId ||
        ''
    )
    setInspectionStartTime(body.inspection_start_time ? toDatetimeLocalValue(body.inspection_start_time) : toDatetimeLocalValue())
    setInspectionEndTime(body.inspection_end_time ? toDatetimeLocalValue(body.inspection_end_time) : '')
    setAnswers(body.answers || {})
    setAnswerExtras(body.answer_extras || {})
    setSubmitError(null)
  }

  const restoreOfflineDraft = (draft) => {
    try {
      if (isWalkaboutOfflineDraft(draft)) {
        if (!draft?.id) return
        rememberActiveOfflineDraftId(draft.id)
        setOfflineDraftId(draft.id)
        setTemplateId(ESTATE_WALKABOUT_TEMPLATE_ID)
        setWalkaboutResumeDraft(draft)
        return
      }
      setOfflineDraftId(draft.id)
      applyInspectionDraftPayload(draft?.payload || {})
    } catch {
      setSubmitError('Could not reopen the saved inspection on this phone.')
    }
  }

  const handleResumeSavedDraft = () => {
    const draft = resumeDraftPrompt
    setResumeDraftPrompt(null)
    resumeDraftPromptResolvedRef.current = true
    resumeDraftAutosaveRef.current.enabled = true
    if (!draft?.payload) return
    try {
      if (draft.payload.offlineDraftId) setOfflineDraftId(draft.payload.offlineDraftId)
      applyInspectionDraftPayload(draft.payload)
    } catch {
      setSubmitError('Could not restore the saved inspection on this device.')
    }
  }

  const handleDiscardSavedDraft = () => {
    clearInspectionResumeDraft()
    setResumeDraftPrompt(null)
    resumeDraftPromptResolvedRef.current = true
    resumeDraftAutosaveRef.current.enabled = true
  }

  const handleCloseSavedDraftPrompt = () => {
    // Escape / overlay click: keep the saved draft, but pause autosave until the
    // form actually changes so the draft is not overwritten by an empty form.
    resumeDraftAutosaveRef.current = { enabled: false, baseline: JSON.stringify(currentSubmitBody) }
    setResumeDraftPrompt(null)
    resumeDraftPromptResolvedRef.current = true
  }

  const prepareSubmitBodyForUpload = async (body) => {
    if (!submitBodyHasPendingPhotos(body) || !isBrowserOnline()) return body
    try {
      return await uploadPendingPhotosInSubmitBody(body)
    } catch {
      throw new Error('Waiting for internet connection to complete upload.')
    }
  }

  const submitPendingInspection = async (inspectionId) => {
    const submitRes = await safeFetch(`/api/inspections/${inspectionId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        inspection_start_time: datetimeLocalToIso(inspectionStartTime),
        inspection_end_time: datetimeLocalToIso(inspectionEndTime),
      }),
    })
    if (!submitRes) {
      throw new Error('Waiting for internet connection to submit this inspection.')
    }
    const submitData = await submitRes.json().catch(() => ({}))
    if (!submitRes.ok || submitData.error) {
      const msg = submitData.error || submitData.details || `Submit failed (${submitRes.status})`
      throw new Error(msg)
    }
    return submitData
  }

  const submitOfflineDraft = async (draft) => {
    if (hasActivePhotoUploads) {
      setSubmitError('Please wait for photo uploads to finish before submitting this inspection.')
      return
    }
    if (!isOnline) {
      setSubmitError('Waiting for internet connection to submit this inspection.')
      return
    }
    let body = draft?.payload?.submitBody
    if (!body) return
    setIsSubmitting(true)
    setSubmitError(null)
    setSubmitWarning(null)
    submitCompletedRef.current = false
    try {
      body = omitEmbeddedPhotoDataFromSubmitBody(await prepareSubmitBodyForUpload(body))
      const res = await safeFetch('/api/inspections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...body,
          draft: true,
          client_inspection_id: draft?.payload?.offlineDraftId || draft?.id,
        }),
      })
      if (!res) {
        setSubmitError('Waiting for internet connection to submit this inspection.')
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res?.ok || data.error) {
        handleFailedInspectionSave(res, data)
        return
      }
      const inspectionId = data.inspectionId ?? data.id
      if (!inspectionId) {
        setSubmitError('Save reported success but no inspection ID was returned.')
        return
      }
      const submitData = await submitPendingInspection(inspectionId)
      const submitWarnings = [
        ...(Array.isArray(submitData.email_failures) && submitData.email_failures.length > 0
          ? [`Email failures: ${submitData.email_failures.map((failure) => failure.error || failure.email || failure.recipient || 'send failed').join('; ')}`]
          : []),
        ...(Array.isArray(submitData.action_creation_warnings) ? submitData.action_creation_warnings : []),
        ...(submitData.pdfError ? [`PDF warning: ${submitData.pdfError}`] : []),
      ]
      if (submitWarnings.length > 0) {
        storeSubmitWarningForInspection(inspectionId, submitWarnings.join(' '))
      }
      setOfflineDrafts(removeOfflineInspectionDraft(draft.id))
      setOfflineDraftId('')
      setDraftStorageWarning('')
      clearInspectionResumeDraft()
      setSubmitSuccessMessage('Inspection submitted successfully')
      submitCompletedRef.current = true
      router.push(`/inspections/${inspectionId}`)
    } catch (err) {
      setSubmitError(err.message || 'Something went wrong')
    } finally {
      setIsSubmitting(false)
    }
  }

  const debugPseudoInspection = useMemo(
    () =>
      selectedTemplate
        ? {
            id: '(new inspection form — no inspection row until draft or submit)',
            template_id: selectedTemplate.id,
            template_version_id: null,
            template_version_meta: null,
          }
        : null,
    [selectedTemplate]
  )
  const mobileCaretakerGuided =
    !!selectedTemplate &&
    caretakerGuidedView &&
    isCaretakerTemplate(selectedTemplate) &&
    !estateInspectionForm &&
    !isNVTemplate(selectedTemplate)
  const caretakerMobileSteps = useMemo(() => {
    if (!mobileCaretakerGuided) return []
    const steps = []
    for (const section of caretakerSectionsToRender) {
      let caretakerRowIdx = 0
      for (const question of section.questions || []) {
        if (question.nv_hidden) continue
        if (!isNeighbourhoodVoiceQuestionRenderable(question)) continue
        if (!shouldShowQuestion(question, answers)) continue
        steps.push({
          section,
          question,
          label: caretakerRowDisplayLabel(indexToCaretakerRowLetter(caretakerRowIdx++), question),
        })
      }
    }
    return steps
  }, [mobileCaretakerGuided, caretakerSectionsToRender, answers])
  const currentCaretakerMobileStep = caretakerMobileSteps[caretakerMobileStep] || null
  const showMobileCaretakerGuided = mobileCaretakerGuided && caretakerMobileSteps.length > 0
  const isLastCaretakerMobileStep =
    caretakerMobileSteps.length > 0 && caretakerMobileStep === caretakerMobileSteps.length - 1

  useEffect(() => {
    setCaretakerMobileStep(0)
  }, [templateId])

  useEffect(() => {
    if (caretakerMobileStep >= caretakerMobileSteps.length && caretakerMobileSteps.length > 0) {
      setCaretakerMobileStep(caretakerMobileSteps.length - 1)
    }
  }, [caretakerMobileStep, caretakerMobileSteps.length])

  const moveCaretakerMobileStep = (nextStep) => {
    const clamped = Math.max(0, Math.min(nextStep, caretakerMobileSteps.length - 1))
    setCaretakerMobileStep(clamped)
    window.requestAnimationFrame(() => {
      caretakerQuestionCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const handleAnswer = (questionId, value) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }))
    if (isNVTemplate(selectedTemplate) && value === 'No') {
      setExpandedByQuestionId((prev) => ({ ...prev, [questionId]: true }))
    }
    setValidationErrors((prev) => ({
      ...prev,
      [questionId]: undefined,
      [`${questionId}_comment`]: undefined,
      [`${questionId}_photos`]: undefined,
      [`${questionId}_recipient`]: undefined,
      [`${questionId}_authorisation`]: undefined,
      [`${questionId}_authorisation_name`]: undefined,
      [`${questionId}_vehicle_colour`]: undefined,
      [`${questionId}_vehicle_make`]: undefined,
      [`${questionId}_vehicle_model`]: undefined,
      [`${questionId}_vehicle_make_model`]: undefined,
      [`${questionId}_vehicle_registration`]: undefined,
      [`${questionId}_cost_code`]: undefined,
    }))
  }

  const validate = () => {
    const errs = {}
    if (postgresBlockId) {
      const b = formLocations.find((x) => String(x.id) === String(postgresBlockId))
      if (!b) {
        errs.block_id = groundsMaintenanceForm
          ? 'Choose a Grounds Maintenance site'
          : 'Choose a valid location or clear the selection'
      }
    }
    if (!templateId) errs.template_id = 'Select a template'
    if (!selectedTemplate) return { ...errs }
    if (locationRequiredForSelectedTemplate && !postgresBlockId.trim()) {
      errs.block_id = groundsMaintenanceForm ? 'Please select a Grounds Maintenance site' : 'Please select a location'
    }

    let sectionsToValidate = inspectionRenderSections
    if (isCaretakerForm && caretakerInspectionMode === CARETAKER_INSPECTION_MODE_SPECIFIC) {
      if (!caretakerSpecificTaskScope?.sectionId) {
        errs.caretaker_specific_section = 'Please choose which area you are inspecting today'
      } else {
        sectionsToValidate = inspectionRenderSections
          .filter((sec) => String(sec.id) === String(caretakerSpecificTaskScope.sectionId))
          .map((sec) => {
            if (!caretakerSpecificTaskScope.questionId) return sec
            return {
              ...sec,
              questions: (sec.questions || []).filter((q) =>
                caretakerQuestionInScope(q, {
                  mode: CARETAKER_INSPECTION_MODE_SPECIFIC,
                  questionId: caretakerSpecificTaskScope.questionId,
                })
              ),
            }
          })
      }
    }

    sectionsToValidate.forEach((sec) => {
      (sec.questions || []).forEach((q) => {
        if (q.nv_hidden || q.esm_hidden) return
        if (!estateInspectionForm && !isNeighbourhoodVoiceQuestionRenderable(q)) return
        if (!estateInspectionForm && !shouldShowQuestion(q, answers)) return
        const qRawLayout = String(q.question_type_raw ?? '').toLowerCase()
        const qExplicitLayout = /instruction|section_header|divider|^info$|^static$|^label$/i.test(qRawLayout)
        const qIdx = estateChecklistIndexByQid.get(q.id)
        if (
          estateInspectionForm &&
          isEstateInspectionInstructionalQuestion(q) &&
          !(qIdx != null && !qExplicitLayout)
        ) {
          return
        }
        const checklistIdx = qIdx
        const qForType = estateEffectiveQuestionForRendering(q, estateInspectionForm, checklistIdx, esmInspectionForm)
        const qType = getQuestionType(qForType)
        const v = answers[q.id]

        if (qType === 'yes_no') {
          const validValues = ['Yes', 'No', 'NA']
          const normalized = v != null ? String(v).trim() : ''
          if (q.is_required && !validValues.includes(normalized)) {
            errs[q.id] = 'Please select Yes, No, or NA'
          }
          const commentWhen = q.comment_required_when
          const photoWhen = q.photo_required_when
          const isNo = normalized === 'No'
          const isYes = normalized === 'Yes'
          const commentRequired =
            (commentWhen === 'on_no' && isNo) || (commentWhen === 'on_yes' && isYes) || commentWhen === 'always'
          const photoRequired =
            (photoWhen === 'on_no' && isNo) || (photoWhen === 'on_yes' && isYes) || photoWhen === 'always'
          const extras = answerExtras[q.id] || {}
          if (commentRequired && !(extras.comment || '').trim()) {
            errs[`${q.id}_comment`] = 'Comment is required'
          }
          if (
            !commentRequired &&
            isYes &&
            (q.require_comment_on_yes === true || q.caretaker_comment_on_yes === true) &&
            !(extras.comment || '').trim()
          ) {
            errs[`${q.id}_comment`] = 'Comment is required'
          }
          if (
            !commentRequired &&
            isNo &&
            q.require_comment_on_no === true &&
            !(extras.comment || '').trim()
          ) {
            errs[`${q.id}_comment`] = 'Comment is required'
          }
          const photoUrls = Array.isArray(extras.photo_urls) ? extras.photo_urls.filter((u) => typeof u === 'string' && u) : []
          if (photoRequired && photoUrls.length === 0) {
            errs[`${q.id}_photos`] = 'At least one photo is required'
          }
          if (q.esm_q4_abandoned_vehicle === true && isYes) {
            if (photoUrls.length === 0) {
              errs[`${q.id}_photos`] = 'Vehicle/issue photo is required'
            }
            const idCardPhotos = Array.isArray(extras.id_card_photo_urls)
              ? extras.id_card_photo_urls.filter((u) => typeof u === 'string' && u)
              : []
            if (idCardPhotos.length === 0) {
              errs[`${q.id}_photos`] = 'Vehicle/issue photo and ID card photo are required'
            }
            if (!(extras.comment || '').trim()) {
              errs[`${q.id}_comment`] = 'Comment/location is required'
            }
            for (const gap of esmAbandonedVehicleReferralFieldErrors({
              question: q,
              answer: normalized,
              extras,
              officerName: reportingOfficerDisplayName(user),
              photoUrls,
            })) {
              errs[`${q.id}_${gap.field}`] = gap.message
            }
          }
          if (q.caretaker_recipient_on_yes && isYes && !(extras.recipient_person_id || '').trim()) {
            errs[`${q.id}_recipient`] = 'Please select a recipient'
          }
          if (q.action_recipient_required_when && showRecipientForAnswer(q.action_recipient_required_when, normalized) && !(extras.recipient_person_id || '').trim()) {
            errs[`${q.id}_recipient`] = 'Please select a recipient'
          }
          if (q.esm_recipient_on_yes === true && isYes && !(extras.recipient_person_id || '').trim()) {
            errs[`${q.id}_recipient`] = 'Please select a recipient'
          }
          return
        }

        if (qType === 'caretaker_routing_bundle') {
          const ex = answerExtras[q.id] || {}
          const photos = Array.isArray(ex.photo_urls) ? ex.photo_urls.filter((u) => typeof u === 'string' && u) : []
          if (!(ex.recipient_person_id || '').trim()) {
            errs[`${q.id}_recipient`] = 'Recipient is required'
          }
          if (photos.length === 0) {
            errs[`${q.id}_photos`] = 'At least one photo is required for routing'
          }
          return
        }

        if (qType === 'nv_issues_report') {
          const ex = answerExtras[q.id] || {}
          const yn = (x) => String(x || '').trim().toLowerCase() === 'yes'
          if (yn(ex.issues_abandoned_properties) || yn(ex.issues_abandoned_vehicles)) {
            const photoUrls = Array.isArray(ex.photo_urls) ? ex.photo_urls.filter((u) => typeof u === 'string' && u) : []
            if (photoUrls.length === 0) {
              errs[`${q.id}_photos`] = 'Please add at least one photo when you answer Yes'
            }
          }
          return
        }

        if (qType === 'graded' || qType === 'nv_standard') {
          const extras = answerExtras[q.id] || {}
          const isStd = qType === 'nv_standard'
          const photoWhenG = qForType.photo_required_when ?? q.photo_required_when
          const needPhoto =
            isStd ||
            !!qForType.nv_graded_require_comment_photo ||
            (estateInspectionForm && photoWhenG === 'always')
          const needComment = isStd || needPhoto || !!qForType.nv_graded_require_comment_only
          if (!needComment && !isStd) {
            if (q.is_required && (v === undefined || v === null || (typeof v === 'string' && !v.trim()))) {
              errs[q.id] = 'Required'
            }
            return
          }
          const grade = v != null && String(v).trim() !== ''
          if (q.is_required && !grade) {
            errs[q.id] = 'Please select a grade'
            return
          }
          if (grade) {
            if (needComment && !(extras.comment || '').trim()) {
              errs[`${q.id}_comment`] = 'Comment is required'
            }
            const photoUrls = Array.isArray(extras.photo_urls) ? extras.photo_urls.filter((u) => typeof u === 'string' && u) : []
            if (needPhoto) {
              if (photoUrls.length === 0) {
                errs[`${q.id}_photos`] = 'A photo is required'
              }
            }
            if (q.esm_recipient_on_photo === true && photoUrls.length > 0 && !(extras.recipient_person_id || '').trim()) {
              errs[`${q.id}_recipient`] = 'Please select a recipient'
            }
          }
          return
        }

        if (qType === 'long_text') {
          if (q.is_required && (v === undefined || v === null || !String(v).trim())) {
            errs[q.id] = 'Required'
          }
          return
        }

        if (qType === 'nv_q24') {
          return
        }

        if (qType === 'nv_q25') {
          const ex = answerExtras[q.id] || {}
          if (q.is_required) {
            const paperPhotos = Array.isArray(ex.paper_form_photo_urls)
              ? ex.paper_form_photo_urls.filter((u) => typeof u === 'string' && u)
              : Array.isArray(ex.photo_urls)
                ? ex.photo_urls.filter((u) => typeof u === 'string' && u)
                : []
            if (!(ex.completion_method || '').trim()) {
              errs[q.id] = 'Please choose how the inspection was completed'
            } else if (ex.completion_method === 'Using a paper form' && paperPhotos.length === 0) {
              errs[`${q.id}_photos`] = 'Please upload a photo of the completed paper form'
            } else if (!(ex.visit_date || '').trim()) {
              errs[q.id] = 'Please add the date inspection was completed'
            } else if (!(ex.resident_display_name || '').trim()) {
              errs[q.id] = 'Please enter the resident name'
            } else if (!ex.nv_signoff_confirmed) {
              errs[q.id] = 'Please confirm the declaration'
            }
          }
          return
        }

        if (!q.is_required) return
        if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
          errs[q.id] = 'Required'
        }
      })
    })
    setValidationErrors(errs)
    return errs
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitError(null)
    setSubmitWarning(null)
    submitCompletedRef.current = false
    if (hasActivePhotoUploads) {
      setSubmitError('Please wait for photo uploads to finish before saving this inspection.')
      return
    }
    const errs = validate()
    if (Object.keys(errs).length > 0) {
      if (showMobileCaretakerGuided) {
        const firstInvalidStep = caretakerMobileSteps.findIndex(({ question }) =>
          Object.keys(errs).some((key) => key === question.id || key.startsWith(`${question.id}_`))
        )
        if (firstInvalidStep >= 0) moveCaretakerMobileStep(firstInvalidStep)
      }
      return
    }

    setIsSubmitting(true)
    try {
      if (showInspectionTimingFields && !inspectionEndTime) {
        setInspectionEndTime(toDatetimeLocalValue())
      }
      if (!isOnline) {
        saveCurrentOfflineDraft()
        setIsSubmitting(false)
        return
      }
      let submitBody = currentSubmitBody
      if (isOnline && submitBodyHasPendingPhotos(submitBody)) {
        submitBody = await prepareSubmitBodyForUpload(submitBody)
      }
      submitBody = omitEmbeddedPhotoDataFromSubmitBody(submitBody)
      // Stable submission id so a retry/duplicate submit converges on one record.
      const clientInspectionId = offlineDraftId || createOfflineDraftId()
      if (!offlineDraftId) setOfflineDraftId(clientInspectionId)
      const res = await safeFetch('/api/inspections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...submitBody, draft: true, client_inspection_id: clientInspectionId }),
      })
      if (!res) {
        saveCurrentOfflineDraft()
        setIsSubmitting(false)
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        handleFailedInspectionSave(res, data)
        return
      }
      if (debugTemplateVersion) {
        setLastDraftPostResponse(data)
        logInspectionTemplateDebug({ source: 'POST /api/inspections submit', body: data })
      }
      if (data.error) {
        handleFailedInspectionSave(res, data)
        return
      }
      const inspectionId = data.inspectionId ?? data.id
      if (!inspectionId) {
        setSubmitError('Save may have succeeded. Open the inspections list to confirm, or try again.')
        return
      }

      const submitData = await submitPendingInspection(inspectionId)
      const submitWarnings = [
        ...(Array.isArray(submitData.email_failures) && submitData.email_failures.length > 0
          ? [`Email failures: ${submitData.email_failures.map((failure) => failure.error || failure.email || failure.recipient || 'send failed').join('; ')}`]
          : []),
        ...(Array.isArray(submitData.action_creation_warnings) ? submitData.action_creation_warnings : []),
        ...(submitData.pdfError ? [`PDF warning: ${submitData.pdfError}`] : []),
      ]
      if (submitWarnings.length > 0) {
        storeSubmitWarningForInspection(inspectionId, submitWarnings.join(' '))
      }

      if (offlineDraftId) {
        setOfflineDrafts(removeOfflineInspectionDraft(offlineDraftId))
        setOfflineDraftId('')
      }
      setDraftStorageWarning('')
      clearInspectionResumeDraft()
      setSubmitSuccessMessage('Inspection submitted successfully')
      submitCompletedRef.current = true
      router.push(`/inspections/${inspectionId}`)
    } catch (err) {
      if (!isBrowserOnline()) {
        saveCurrentOfflineDraft()
        return
      }
      setSubmitError(err.message || 'Something went wrong')
    } finally {
      setIsSubmitting(false)
    }
  }

  if (loading && isOnline) {
    return (
      <div>
        <p>Loading templates...</p>
      </div>
    )
  }

  if (formPermissionBlocked) {
    return (
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '1.5rem' }}>
        <Link href="/templates" style={{ color: '#0f766e', textDecoration: 'none', fontSize: 14 }}>
          ← Back to Forms
        </Link>
        <div
          style={{
            marginTop: 16,
            padding: '1.5rem',
            borderRadius: 12,
            border: '2px solid #f59e0b',
            background: '#fffbeb',
            color: '#92400e',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.35rem', color: '#78350f' }}>You cannot start this form yet</h1>
          <p style={{ margin: '0.75rem 0 0', lineHeight: 1.55 }}>{formPermissionBlockedMessage}</p>
          <p style={{ margin: '0.75rem 0 0', lineHeight: 1.55, fontWeight: 600 }}>
            Do not fill in this inspection — it will not be saved until your role is assigned.
          </p>
        </div>
      </div>
    )
  }

  if (selectedTemplate && isEstateWalkaboutTemplate(selectedTemplate)) {
    return (
      <EstateWalkaboutNewInspectionForm
        key={walkaboutResumeDraft?.id || 'walkabout'}
        blocks={blocks}
        templates={templates}
        templateId={templateId}
        setTemplateId={setTemplateId}
        templateLocked={isTemplateLocked}
        initialDraftToRestore={walkaboutResumeDraft}
      />
    )
  }

  return (
    <div>
      {resumeDraftPrompt ? (
        <ResumeInspectionDraftModal
          inspectionType={
            resumeDraftPrompt.payload.templateName || resumeDraftPrompt.payload.formType || 'Inspection'
          }
          locationLabel={resumeDraftPrompt.payload.locationLabel || resumeDraftPrompt.payload.location || ''}
          savedAtLabel={formatResumeDraftSavedAt(resumeDraftPrompt.savedAt)}
          onResume={handleResumeSavedDraft}
          onDiscard={handleDiscardSavedDraft}
          onClose={handleCloseSavedDraftPrompt}
        />
      ) : null}
      <div style={{ marginBottom: '2rem' }}>
        <Link
          href="/"
          style={{
            color: '#3b82f6',
            textDecoration: 'none',
            fontSize: '0.875rem',
            display: 'inline-block',
            marginBottom: '1rem',
          }}
        >
          ← Back to Inspections
        </Link>
        <h1 style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold' }}>
          New Inspection
        </h1>
        <p style={{ margin: '0.5rem 0 0 0', color: '#6b7280' }}>
          Optional location, location note if needed, then complete the questions below.
        </p>
      </div>

      {debugTemplateVersion && selectedTemplate ? (
        <InspectionTemplateVersionDebugPanel
          inspection={debugPseudoInspection}
          liveAirtableSummary={liveFormTemplateSummary}
          postCreateSnapshotDebug={lastDraftPostResponse?.snapshotDebug}
          draftPostResponse={lastDraftPostResponse}
          heading="New inspection — live /api/templates shape (?debug=1). After draft/submit, see draft_post_response."
        />
      ) : null}

      {loadError && isOnline ? (
        <div
          style={{
            marginBottom: '1rem',
            padding: '0.85rem 1rem',
            background: '#fef2f2',
            color: '#b91c1c',
            borderRadius: '0.5rem',
            fontSize: '0.875rem',
          }}
        >
          {loadError}
        </div>
      ) : null}

      <OfflineInspectionStatusPanel
        isOnline={isOnline}
        isSubmitting={isSubmitting}
        activeDraftId={offlineDraftId}
        activeDraftPayload={currentDraftPayload}
        offlineDrafts={offlineDrafts}
        blocks={locationBlocks}
        submitSuccessMessage={submitSuccessMessage}
        storageWarning={draftStorageWarning}
        onReopenDraft={restoreOfflineDraft}
        onDeleteDraft={handleDeleteDeviceDraft}
        onSubmitDraft={submitOfflineDraft}
      />

      {matchingCaretakerDrafts.length > 0 ? (
        <div
          style={{
            maxWidth: 800,
            margin: '0 0 1rem',
            padding: '0.85rem 1rem',
            border: '1px solid #93c5fd',
            borderRadius: '0.5rem',
            background: '#eff6ff',
            color: '#1e3a8a',
            fontSize: '0.875rem',
            lineHeight: 1.45,
          }}
          role="status"
          aria-live="polite"
        >
          <strong>Resume saved inspection?</strong>
          <p style={{ margin: '0.35rem 0 0 0' }}>
            Saved caretaker inspection draft{matchingCaretakerDrafts.length === 1 ? '' : 's'} from
            this phone match the current template and location. Drafts are kept until you submit,
            discard them, or clear this browser&apos;s storage.
          </p>
          <div style={{ display: 'grid', gap: '0.75rem', marginTop: '0.75rem' }}>
            {matchingCaretakerDrafts.map((draft) => {
              const draftLocation = getCaretakerDraftDisplayLocation(draft)
              const savedAt = draft.updatedAt || draft.createdAt ? formatDraftLastSaved(draft) : ''
              return (
                <div
                  key={draft.id}
                  style={{
                    display: 'grid',
                    gap: '0.5rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid #bfdbfe',
                  }}
                >
                  <div>
                    <p style={{ margin: 0, fontWeight: 700, color: '#172554' }}>
                      {draft.payload?.templateName || draft.payload?.formType || draft.label || 'Caretaker Inspection'}
                    </p>
                    {draftLocation ? (
                      <p style={{ margin: '0.2rem 0 0' }}>Location: {draftLocation}</p>
                    ) : null}
                    {savedAt ? (
                      <p style={{ margin: '0.2rem 0 0', color: '#475569' }}>Last saved: {savedAt}</p>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => restoreOfflineDraft(draft)}
                      style={{
                        padding: '0.5rem 0.85rem',
                        border: 'none',
                        borderRadius: '0.375rem',
                        background: '#1d4ed8',
                        color: 'white',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={() => discardCaretakerDraft(draft.id)}
                      style={{
                        padding: '0.5rem 0.85rem',
                        border: '1px solid #bfdbfe',
                        borderRadius: '0.375rem',
                        background: 'white',
                        color: '#1d4ed8',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      <form
        onSubmit={handleSubmit}
        style={{
          backgroundColor: 'white',
          padding: isMobile ? '1rem' : '2rem',
          borderRadius: '0.5rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
          maxWidth: isMobile ? '100%' : '800px',
          width: mobileStackedInspectionForm ? '100%' : undefined,
          boxSizing: 'border-box',
        }}
      >
        {submitError && (
          <div
            role="alert"
            style={{
              padding: '1rem 1.1rem',
              marginBottom: '1.5rem',
              backgroundColor: '#fef2f2',
              color: '#991b1b',
              border: '2px solid #dc2626',
              borderRadius: '0.5rem',
              fontSize: '0.9375rem',
              lineHeight: 1.55,
              fontWeight: 500,
            }}
          >
            <strong style={{ display: 'block', marginBottom: 6, fontSize: '1rem' }}>Inspection not saved</strong>
            {submitError}
          </div>
        )}

        {submitWarning && (
          <div
            style={{
              padding: '0.75rem',
              marginBottom: '1.5rem',
              backgroundColor: '#fef3c7',
              color: '#92400e',
              borderRadius: '0.375rem',
              fontSize: '0.875rem',
            }}
          >
            Inspection submitted, but follow-up work needs attention: {submitWarning}
          </div>
        )}

        {hasActivePhotoUploads && (
          <div
            style={{
              padding: '0.75rem',
              backgroundColor: '#fffbeb',
              border: '1px solid #f59e0b',
              borderRadius: '0.375rem',
              color: '#92400e',
              marginBottom: '1rem',
              fontSize: '0.875rem',
            }}
          >
            Photo upload in progress. Please wait until all photos finish uploading before saving this inspection.
          </div>
        )}

        {showInspectionTimingFields && (
          <div style={{ marginBottom: '1.5rem', padding: '1rem', backgroundColor: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: '0.5rem' }}>
            <h2 style={{ margin: '0 0 0.75rem', fontSize: '1rem', fontWeight: 700, color: '#111827' }}>Inspection time</h2>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
              <div>
                <label htmlFor="inspection_start_time" style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  Inspection start time
                </label>
                <input
                  id="inspection_start_time"
                  type="datetime-local"
                  value={inspectionStartTime}
                  onChange={(e) => setInspectionStartTime(e.target.value)}
                  style={{ width: '100%', padding: '0.75rem', border: '1px solid #d1d5db', borderRadius: '0.375rem', fontSize: '1rem', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label htmlFor="inspection_end_time" style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}>
                  Inspection end time
                </label>
                <input
                  id="inspection_end_time"
                  type="datetime-local"
                  value={inspectionEndTime}
                  onChange={(e) => setInspectionEndTime(e.target.value)}
                  style={{ width: '100%', padding: '0.75rem', border: '1px solid #d1d5db', borderRadius: '0.375rem', fontSize: '1rem', boxSizing: 'border-box' }}
                />
                <p style={{ margin: '0.35rem 0 0', fontSize: '0.8125rem', color: '#6b7280' }}>
                  Leave blank to use the submit time.
                </p>
              </div>
            </div>
            {inspectionDurationLabel ? (
              <p style={{ margin: '0.75rem 0 0', fontSize: '0.875rem', color: '#374151' }}>Duration: {inspectionDurationLabel}</p>
            ) : null}
          </div>
        )}

        <div style={{ marginBottom: '1.5rem' }}>
          <label
            htmlFor="postgres_block_id"
            style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}
          >
            Location
            {locationRequiredForSelectedTemplate && <span style={{ color: '#ef4444', marginLeft: 4 }}>*</span>}
          </label>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.8125rem', color: '#6b7280' }}>
            {groundsMaintenanceForm
              ? 'Choose the Grounds Maintenance site for this inspection. Lot 4 extra care schemes and hostels are included here and are not added to the normal block list. A site does not have to be linked to a block.'
              : locationRequiredForSelectedTemplate
              ? 'If the exact location is not in the dropdown, users should select the closest option and provide full details in the notes/comments field.'
              : 'Optional: choose a location from the list, or leave blank and use the location note below.'}
          </p>
          <LocationBlockSelector
            id="postgres_block_id"
            name="postgres_block_id"
            value={postgresBlockId}
            onChange={(nextValue) => {
              setPostgresBlockId(nextValue)
              if (nextValue) setRetiredBlockNotice('')
              setValidationErrors((prev) => ({ ...prev, block_id: undefined }))
            }}
            locations={formLocations}
            required={locationRequiredForSelectedTemplate}
            error={!!validationErrors.block_id}
            selectLabel={groundsMaintenanceForm ? '— Select Grounds Maintenance site —' : '— Select location —'}
            noneLabel="— None selected —"
            style={{
              width: '100%',
              padding: '0.75rem',
              border: validationErrors.block_id ? '1px solid #ef4444' : '1px solid #d1d5db',
              borderRadius: '0.375rem',
              fontSize: '1rem',
              backgroundColor: 'white',
              minHeight: 44,
            }}
          />
          {groundsMaintenanceForm && groundsSitesStatus === 'loading' && (
            <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#6b7280' }}>Loading Grounds Maintenance sites…</p>
          )}
          {groundsMaintenanceForm && groundsSitesStatus === 'error' && (
            <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#ef4444' }}>
              The Grounds Maintenance site list could not be loaded.
            </p>
          )}
          {!groundsMaintenanceForm && locationBlocks.length === 0 && (
            <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#6b7280' }}>
              No locations in the list yet. Contact your administrator if you expected to see blocks here.
            </p>
          )}
          {retiredBlockNotice && (
            <p role="status" style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#92400e' }}>
              {retiredBlockNotice}
            </p>
          )}
          {validationErrors.block_id && (
            <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#ef4444' }}>{validationErrors.block_id}</p>
          )}
        </div>

        <div style={{ marginBottom: '1.5rem' }}>
          <label
            htmlFor="location"
            style={{
              display: 'block',
              marginBottom: '0.5rem',
              fontSize: '0.875rem',
              fontWeight: 500,
              color: '#374151',
            }}
          >
            Location notes/comments (optional)
          </label>
          <input
            type="text"
            id="location"
            name="location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Stairwell, entrance, flat number, or exact location details"
            style={{
              width: '100%',
              padding: '0.75rem',
              border: '1px solid #d1d5db',
              borderRadius: '0.375rem',
              fontSize: '1rem',
            }}
          />
        </div>

        {isTemplateLocked ? (
          <div style={{ marginBottom: '1.5rem', padding: '0.75rem 1rem', backgroundColor: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '0.5rem' }}>
            <div style={{ fontSize: '0.75rem', color: '#6b7280', marginBottom: '0.25rem' }}>Template</div>
            <div style={{ fontSize: '0.9375rem', fontWeight: 600, color: '#111827' }}>
              {selectedTemplate
                ? ((selectedTemplate.name || selectedTemplate.template_key || '').trim() || selectedTemplate.id)
                : 'Loading template...'}
            </div>
          </div>
        ) : (
          <div style={{ marginBottom: '1.5rem' }}>
            <label
              htmlFor="template_id"
              style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}
            >
              Template <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <select
              id="template_id"
              name="template_id"
              value={templateId}
              onChange={(e) => {
                setTemplateId(e.target.value)
                setAnswers({})
                setAnswerExtras({})
                setCaretakerInspectionMode(CARETAKER_INSPECTION_MODE_FULL)
                setCaretakerSpecificSectionId('')
                setCaretakerGuidedView(false)
                setValidationErrors((prev) => {
                  const next = { ...prev }
                  delete next.template_id
                  delete next.caretaker_specific_section
                  return next
                })
              }}
              required
              style={{
                width: '100%',
                padding: '0.75rem',
                border: validationErrors.template_id ? '1px solid #ef4444' : '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: '1rem',
                backgroundColor: 'white',
                minHeight: 44,
              }}
            >
              <option value="">— Select template —</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {(t.name || t.template_key || '').trim() && !(t.name || t.template_key || '').trim().startsWith('rec')
                    ? (t.name || t.template_key).trim()
                    : `Template ${(t.id || '').slice(0, 12)}…`}
                </option>
              ))}
            </select>
            {validationErrors.template_id && (
              <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: '#ef4444' }}>{validationErrors.template_id}</p>
            )}
          </div>
        )}

        {selectedTemplate && isNVTemplate(selectedTemplate) && (
          <div style={{ marginBottom: '1.5rem', padding: '1.25rem', backgroundColor: '#EFF6FF', border: '1px solid #1D4ED8', borderRadius: '0.5rem' }}>
            <p style={{ margin: '0 0 0.75rem 0', fontSize: '1rem', fontWeight: 500, color: '#1E3A8A' }}>Neighbourhood Voice template</p>
            <p style={{ margin: 0, fontSize: '0.9375rem', color: '#374151', marginBottom: '1rem' }}>
              Use the guided wizard for one question at a time, progress bar, autosave, and a clearer review step.
            </p>
            <button
              type="button"
              onClick={startWizard}
              disabled={startingWizard}
              style={{
                padding: '0.75rem 1.25rem',
                backgroundColor: '#1E3A8A',
                color: '#fff',
                border: 'none',
                borderRadius: '0.5rem',
                fontWeight: 600,
                cursor: startingWizard ? 'not-allowed' : 'pointer',
                fontSize: '0.9375rem',
              }}
            >
              {startingWizard ? 'Starting…' : 'Start guided inspection'}
            </button>
          </div>
        )}

        {isCaretakerForm && !estateInspectionForm ? (
          <div style={{ marginBottom: '1.5rem', padding: '1.25rem', backgroundColor: '#EFF6FF', border: '1px solid #1D4ED8', borderRadius: '0.5rem' }}>
            <p style={{ margin: '0 0 0.75rem 0', fontSize: '1rem', fontWeight: 500, color: '#1E3A8A' }}>
              Caretaker guided inspection
            </p>
            <p style={{ margin: 0, fontSize: '0.9375rem', color: '#374151', marginBottom: '1rem' }}>
              The full form is shown by default. You can switch to a guided view with one question at a time and a progress bar.
            </p>
            <button
              type="button"
              onClick={() => {
                setCaretakerGuidedView((current) => !current)
                setCaretakerMobileStep(0)
              }}
              style={{
                padding: '0.75rem 1.25rem',
                backgroundColor: '#1E3A8A',
                color: '#fff',
                border: 'none',
                borderRadius: '0.5rem',
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: '0.9375rem',
              }}
            >
              {caretakerGuidedView ? 'Return to full form' : 'Start guided inspection'}
            </button>
          </div>
        ) : null}

        {isCaretakerForm && selectedTemplate ? (
          <CaretakerInspectionModeSelector
            mode={caretakerInspectionMode}
            onModeChange={(nextMode) => {
              setCaretakerInspectionMode(nextMode)
              if (nextMode === CARETAKER_INSPECTION_MODE_FULL) {
                setCaretakerSpecificSectionId('')
              }
              setValidationErrors((prev) => {
                const next = { ...prev }
                delete next.caretaker_specific_section
                return next
              })
            }}
            sectionId={caretakerSpecificSectionId}
            onSectionChange={(nextSectionId) => {
              setCaretakerSpecificSectionId(nextSectionId)
              setValidationErrors((prev) => {
                const next = { ...prev }
                delete next.caretaker_specific_section
                return next
              })
            }}
            sectionOptions={caretakerSectionOptions}
            sectionError={validationErrors.caretaker_specific_section}
            isMobile={isMobile}
          />
        ) : null}

        {selectedTemplate && inspectionRenderSections.length > 0 && (
          showMobileCaretakerGuided && currentCaretakerMobileStep ? (
            <div ref={caretakerQuestionCardRef} style={{ marginBottom: '1.5rem', scrollMarginTop: 12 }}>
              <div style={{ marginBottom: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8, fontSize: '0.8125rem', color: '#6b7280' }}>
                  <span style={{ fontWeight: 600, color: '#111827' }}>
                    Question {caretakerMobileStep + 1} of {caretakerMobileSteps.length}
                  </span>
                  <span>{Math.round(((caretakerMobileStep + 1) / caretakerMobileSteps.length) * 100)}%</span>
                </div>
                <div style={{ height: 6, overflow: 'hidden', borderRadius: 999, backgroundColor: '#e5e7eb' }}>
                  <div
                    style={{
                      width: `${((caretakerMobileStep + 1) / caretakerMobileSteps.length) * 100}%`,
                      height: '100%',
                      borderRadius: 999,
                      backgroundColor: '#2563eb',
                      transition: 'width 150ms ease',
                    }}
                  />
                </div>
              </div>

              <section
                style={{
                  padding: '1rem',
                  border: '1px solid #dbeafe',
                  borderRadius: '0.75rem',
                  backgroundColor: '#fff',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
                }}
              >
                <p style={{ margin: '0 0 0.75rem', color: '#1d4ed8', fontSize: '0.8125rem', fontWeight: 600 }}>
                  {currentCaretakerMobileStep.section.title}
                </p>
                {currentCaretakerMobileStep.section.help_text && (
                  <details style={{ marginBottom: '0.75rem' }}>
                    <summary style={{ color: '#6b7280', cursor: 'pointer', fontSize: '0.8125rem' }}>
                      Guidance
                    </summary>
                    <p style={{ margin: '0.5rem 0 0', color: '#6b7280', fontSize: '0.8125rem' }}>
                      {currentCaretakerMobileStep.section.help_text}
                    </p>
                  </details>
                )}
                <InspectionQuestion
                  key={currentCaretakerMobileStep.question.id}
                  question={currentCaretakerMobileStep.question}
                  value={answers[currentCaretakerMobileStep.question.id]}
                  onChange={handleAnswer}
                  error={validationErrors[currentCaretakerMobileStep.question.id]}
                  errorComment={validationErrors[`${currentCaretakerMobileStep.question.id}_comment`]}
                  errorPhotos={validationErrors[`${currentCaretakerMobileStep.question.id}_photos`]}
                  answerExtras={answerExtras[currentCaretakerMobileStep.question.id]}
                  onAnswerExtras={(questionId, updates) =>
                    setAnswerExtras((prev) => ({
                      ...prev,
                      [questionId]: mergeInspectionAnswerExtras(prev[questionId], updates),
                    }))
                  }
                  createActionOnNo={currentCaretakerMobileStep.question.create_action_on_no}
                  isNvTemplate={false}
                  expandedByQuestionId={expandedByQuestionId}
                  peopleOptions={peopleOptions}
                  standardInspectionForm={usesStandardInspectionFormUI(selectedTemplate)}
                  isEstateInspectionForm={false}
                  caretakerPartLabel={currentCaretakerMobileStep.label}
                />
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: '0.75rem',
                    marginTop: '0.75rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid #e5e7eb',
                  }}
                >
                  {answerExtras[currentCaretakerMobileStep.question.id]?.raise_issue ? (
                    <span style={{ fontSize: '0.8125rem', color: '#166534', fontWeight: 600 }}>
                      Issue will be added
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      const questionId = currentCaretakerMobileStep.question.id
                      setAnswerExtras((prev) => ({
                        ...prev,
                        [questionId]: mergeInspectionAnswerExtras(prev[questionId], {
                          raise_issue: !prev[questionId]?.raise_issue,
                        }),
                      }))
                    }}
                    aria-pressed={Boolean(answerExtras[currentCaretakerMobileStep.question.id]?.raise_issue)}
                    style={{
                      minHeight: 40,
                      padding: '0.5rem 0.85rem',
                      border: '1px solid #2563eb',
                      borderRadius: '0.375rem',
                      backgroundColor: answerExtras[currentCaretakerMobileStep.question.id]?.raise_issue
                        ? '#eff6ff'
                        : '#fff',
                      color: '#1d4ed8',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {answerExtras[currentCaretakerMobileStep.question.id]?.raise_issue
                      ? 'Remove issue'
                      : 'Add issue'}
                  </button>
                </div>
              </section>

              <div style={{ display: 'flex', gap: 12, marginTop: '1rem' }}>
                <button
                  type="button"
                  onClick={() => moveCaretakerMobileStep(caretakerMobileStep - 1)}
                  disabled={caretakerMobileStep === 0}
                  style={{
                    flex: 1,
                    minHeight: 48,
                    border: '1px solid #d1d5db',
                    borderRadius: '0.5rem',
                    backgroundColor: caretakerMobileStep === 0 ? '#f3f4f6' : '#fff',
                    color: caretakerMobileStep === 0 ? '#9ca3af' : '#374151',
                    fontWeight: 600,
                  }}
                >
                  Back
                </button>
                {!isLastCaretakerMobileStep && (
                  <button
                    type="button"
                    onClick={() => moveCaretakerMobileStep(caretakerMobileStep + 1)}
                    style={{
                      flex: 1,
                      minHeight: 48,
                      border: 'none',
                      borderRadius: '0.5rem',
                      backgroundColor: '#2563eb',
                      color: '#fff',
                      fontWeight: 600,
                    }}
                  >
                    Next
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div style={{ marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '1rem', color: '#111827' }}>
                Sections &amp; questions
              </h2>
              {isCaretakerForm &&
              caretakerInspectionMode === CARETAKER_INSPECTION_MODE_SPECIFIC &&
              !caretakerSpecificSectionId ? (
                <p style={{ margin: '0 0 1rem', fontSize: '0.875rem', color: '#6b7280' }}>
                  Choose a section above to show the questions for today&apos;s task.
                </p>
              ) : null}
              {estateInspectionForm ? (
                <div style={{ margin: '-0.5rem 0 1rem' }}>
                  <button
                    type="button"
                    onClick={() => setShowEstateFormGuidance((v) => !v)}
                    style={{
                      padding: '0.25rem 0.65rem',
                      fontSize: '0.8125rem',
                      fontWeight: 600,
                      color: '#2563eb',
                      background: '#fff',
                      border: '1px solid #e5e7eb',
                      borderRadius: 6,
                      cursor: 'pointer',
                    }}
                  >
                    {showEstateFormGuidance ? 'Hide guidance' : 'View guidance'}
                  </button>
                  {showEstateFormGuidance ? (
                    <p style={{ margin: '0.5rem 0 0', fontSize: '0.875rem', color: '#6b7280', lineHeight: 1.5 }}>
                      Sections follow your inspection template (order and titles). Grading is A–D–NA. Photo upload appears when
                      the template is set to require or allow a photo for that question.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {(isNVTemplate(selectedTemplate)
                ? inspectionRenderSections.filter((s) => s.id !== 'nv-sec-remaining')
                : isCaretakerForm
                  ? caretakerSectionsToRender
                  : inspectionRenderSections
              ).map((section, sectionIdx) => (
                <div
                  key={section.id}
                  ref={(el) => {
                    if (isCaretakerForm) caretakerSectionRefs.current[section.id] = el
                  }}
                  id={isCaretakerForm ? `caretaker-section-${section.id}` : undefined}
                  style={{
                    marginBottom: mobileStackedInspectionForm ? '1rem' : '2rem',
                    padding: mobileStackedInspectionForm ? '1rem' : '0 0 1.5rem',
                    border: mobileStackedInspectionForm ? '1px solid #e5e7eb' : 'none',
                    borderBottom: mobileStackedInspectionForm ? '1px solid #e5e7eb' : '1px solid #e5e7eb',
                    borderRadius: mobileStackedInspectionForm ? '0.75rem' : 0,
                    backgroundColor: mobileStackedInspectionForm ? '#fff' : 'transparent',
                    boxSizing: 'border-box',
                  }}
                >
                  <h3 style={{ fontSize: '1.125rem', fontWeight: 600, marginBottom: '0.5rem', color: '#374151' }}>
                    {estateInspectionForm || esmInspectionForm ? (
                      <>
                        <span
                          style={{
                            fontWeight: 700,
                            color: '#111827',
                            marginRight: '0.35rem',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {estateAirtableSectionDisplayNumber(section, sectionIdx + 1)}.
                        </span>
                        {stripLeadingOrderedNumber(section.title || section.name) || 'Section'}
                      </>
                    ) : (
                      section.title
                    )}
                  </h3>
                  {(estateInspectionForm || esmInspectionForm) && (section.what_to_look_for || section.help_text) ? (
                    <div
                      style={{
                        marginBottom: '1rem',
                        padding: '0.75rem 1rem',
                        backgroundColor: '#f9fafb',
                        borderRadius: '0.375rem',
                        border: '1px solid #e5e7eb',
                        fontSize: '0.875rem',
                        color: '#4b5563',
                        lineHeight: 1.55,
                      }}
                    >
                      {section.what_to_look_for ? (
                        <>
                          <p style={{ margin: '0 0 0.35rem', fontWeight: 600, color: '#374151' }}>What to look for</p>
                          <p style={{ margin: '0 0 0.75rem', whiteSpace: 'pre-wrap' }}>{section.what_to_look_for}</p>
                        </>
                      ) : null}
                      {section.help_text && section.help_text !== section.what_to_look_for ? (
                        <>
                          <p style={{ margin: '0 0 0.35rem', fontWeight: 600, color: '#374151' }}>
                            {section.what_to_look_for ? 'Additional help' : 'Help'}
                          </p>
                          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{section.help_text}</p>
                        </>
                      ) : null}
                    </div>
                  ) : (
                    section.help_text && (
                      <p style={{ fontSize: '0.875rem', color: '#6b7280', marginBottom: '1rem' }}>{section.help_text}</p>
                    )
                  )}
                  {(() => {
                    let caretakerRowIdx = 0
                    let estateSectionSeq = 0
                    const useEstateListLayout = estateInspectionForm || esmInspectionForm
                    const seenEsmIssueQuestionKeys = new Set()
                    const rows = (section.questions || []).filter((q, idx) => {
                      const hidden = q.nv_hidden || q.esm_hidden
                      const isDupFollowUp = esmInspectionForm && isEsmDuplicateFollowUpRow(q, section)
                      const isDupIssue = esmInspectionForm && isEsmDuplicateIssueQuestion(q, section, seenEsmIssueQuestionKeys)
                      if (hidden || isDupFollowUp || isDupIssue) {
                        return false
                      }
                      if (useEstateListLayout) return true
                      if (!isNeighbourhoodVoiceQuestionRenderable(q)) return false
                      return shouldShowQuestion(q, answers)
                    })
                    const items = rows.map((q) => {
                      estateSectionSeq += 1
                      const estateDisplayNumber = useEstateListLayout
                        ? estateAirtableQuestionDisplayNumber(q, estateSectionSeq)
                        : null
                      const caretakerPartLabel =
                        isCaretakerTemplate(selectedTemplate) && !isNVTemplate(selectedTemplate)
                          ? caretakerRowDisplayLabel(indexToCaretakerRowLetter(caretakerRowIdx++), q)
                          : null
                      const qProps = {
                        question: q,
                        value: answers[q.id],
                        onChange: handleAnswer,
                        error: validationErrors[q.id],
                        errorComment: validationErrors[`${q.id}_comment`],
                        errorPhotos: validationErrors[`${q.id}_photos`],
                        errorRecipient: validationErrors[`${q.id}_recipient`],
                        errorAuthorisation: validationErrors[`${q.id}_authorisation`],
                        errorAuthorisationName: validationErrors[`${q.id}_authorisation_name`],
                        errorVehicleMake: validationErrors[`${q.id}_vehicle_make`],
                        errorVehicleModel: validationErrors[`${q.id}_vehicle_model`],
                        errorVehicleRegistration: validationErrors[`${q.id}_vehicle_registration`],
                        errorCostCode: validationErrors[`${q.id}_cost_code`],
                        reportingOfficerName: reportingOfficerDisplayName(user),
                        answerExtras: answerExtras[q.id],
                        onAnswerExtras: (questionId, updates) =>
                          setAnswerExtras((prev) => ({
                            ...prev,
                            [questionId]: mergeInspectionAnswerExtras(prev[questionId], updates),
                          })),
                        createActionOnNo: q.create_action_on_no,
                        isNvTemplate: isNVTemplate(selectedTemplate),
                        expandedByQuestionId,
                        peopleOptions,
                        standardInspectionForm: usesStandardInspectionFormUI(selectedTemplate),
                        caretakerPartLabel,
                        caretakerTemplate: isCaretakerTemplate(selectedTemplate) && !isNVTemplate(selectedTemplate),
                        estateInspectionForm,
                        esmInspectionForm,
                        estateChecklistIndex: estateChecklistIndexByQid.get(q.id),
                        estateDisplayNumber,
                        mobileStackedForm: mobileStackedInspectionForm,
                        lightCommentTextarea: lightCommentTextareaForTemplate,
                        section,
                        onPhotoUploadStatusChange: handlePhotoUploadStatusChange,
                        onPendingLocalPhotoDraftSaved: flushDraftAfterLocalPhoto,
                      }
                      const questionWrapProps =
                        isCaretakerForm && !isNVTemplate(selectedTemplate)
                          ? {
                              ref: (el) => {
                                caretakerQuestionRefs.current[q.id] = el
                              },
                              id: `caretaker-question-${q.id}`,
                            }
                          : {}
                      return useEstateListLayout ? (
                        <li
                          key={q.id}
                          {...questionWrapProps}
                          style={{ margin: 0, padding: mobileStackedInspectionForm ? '0.75rem 0' : 0, listStyle: 'none' }}
                        >
                          <InspectionQuestion {...qProps} />
                        </li>
                      ) : (
                        <div key={q.id} {...questionWrapProps}>
                          <InspectionQuestion {...qProps} />
                        </div>
                      )
                    })
                    if (estateInspectionForm || esmInspectionForm) {
                      return (
                        <ol
                          style={{
                            listStyle: 'none',
                            margin: 0,
                            padding: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.25rem',
                          }}
                        >
                          {items}
                        </ol>
                      )
                    }
                    return <>{items}</>
                  })()}
                </div>
              ))}
            </div>
          )
        )}

        {!isNVTemplate(selectedTemplate) && (!showMobileCaretakerGuided || isLastCaretakerMobileStep) && (
          <div style={{ marginBottom: '1.5rem' }}>
            <label
              htmlFor="description"
              style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: 500, color: '#374151' }}
            >
              {locationRequiredForSelectedTemplate ? 'Notes / comments' : 'Description'}
            </label>
            <textarea
              className={lightCommentTextareaForTemplate ? 'inspection-comment-textarea' : undefined}
              id="description"
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder={locationRequiredForSelectedTemplate ? 'Add any notes/comments, including full details if the closest dropdown location was selected.' : 'Additional notes...'}
              style={{
                ...(lightCommentTextareaForTemplate ? COMMENT_TEXTAREA_SURFACE : {}),
                width: '100%',
                padding: '0.75rem',
                border: '1px solid #d1d5db',
                borderRadius: '0.375rem',
                fontSize: '1rem',
                fontFamily: 'inherit',
                resize: 'vertical',
              }}
            />
          </div>
        )}

        {(!showMobileCaretakerGuided || isLastCaretakerMobileStep) && (
        <div
          style={{
            display: 'flex',
            gap: '1rem',
            justifyContent: isMobile ? 'flex-start' : 'flex-end',
            flexWrap: 'wrap',
            // Keep the actions clear of the Android gesture/navigation area on phones.
            paddingBottom: isMobile ? 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' : undefined,
          }}
        >
          <Link
            href="/inspections"
            style={{
              padding: '0.75rem 1.5rem',
              minHeight: 44,
              border: '1px solid #d1d5db',
              borderRadius: '0.5rem',
              textDecoration: 'none',
              color: '#374151',
              fontWeight: 500,
              width: 'auto',
              textAlign: 'center',
            }}
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isSubmitting || hasActivePhotoUploads}
            style={{
              padding: '0.75rem 1.5rem',
              minHeight: 44,
              backgroundColor: isSubmitting || hasActivePhotoUploads ? '#9ca3af' : '#3b82f6',
              color: 'white',
              border: 'none',
              borderRadius: '0.5rem',
              fontSize: '1rem',
              fontWeight: 500,
              cursor: isSubmitting || hasActivePhotoUploads ? 'not-allowed' : 'pointer',
              width: 'auto',
              // On phones show the primary action first (left), clear of edge gestures.
              order: isMobile ? -1 : undefined,
              touchAction: 'manipulation',
            }}
          >
            {isSubmitting ? 'Submitting...' : hasActivePhotoUploads ? 'Waiting for photos...' : 'Submit Inspection'}
          </button>
        </div>
        )}
      </form>
      {showBestPracticeGuide && (
        <BestPracticeGuideButton
          title={`${selectedTemplate?.name || 'Inspection'} Best Practice Guide`}
          templateId={selectedTemplate?.id || ''}
          templateKey={selectedTemplate?.template_key || ''}
          templateName={selectedTemplate?.name || selectedTemplate?.template_name || ''}
          guideUrl="/guides/best-practice-guide.pdf"
          openInNewTab
        />
      )}
    </div>
  )
}
