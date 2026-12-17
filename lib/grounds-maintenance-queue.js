/**
 * Grounds Maintenance queue membership.
 * Confident rows from the Grounds Maintenance form, ESM reports and Estate
 * Inspections are included. Free-text historic notes that only might be
 * grounds are flagged and are not added to the queue.
 */

const CONFIDENT_WALKABOUT_QUESTIONS = new Set([
  'ew_it_grounds',
  'ew_it_private_gardens_maintained',
  'ew_it_private_gardens_overgrown',
  'ew_it_play_areas',
])

function categoryKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

function sourceFromRow(row, category) {
  const questionId = String(row.question_id || '')
  const template = `${row.template_name || ''} ${row.inspection_template_name || ''} ${row.inspection_type || ''} ${row.type || ''}`.toLowerCase()
  if (questionId.startsWith('gm_') || category === 'grounds' || template.includes('grounds maintenance')) {
    return 'grounds_form'
  }
  if (questionId.startsWith('ew_') || category === 'estate_walkabout' || template.includes('walkabout') || template.includes('estate inspection')) {
    return 'estate_inspection'
  }
  if (category.startsWith('esm_') || template.includes('esm')) return 'esm'
  return 'other'
}

export function groundsMaintenanceMatch(row = {}) {
  const category = categoryKey(row.category)
  const questionId = String(row.question_id || '')
  const title = String(row.title || '')
  const section = String(row.section_name || '')
  const blob = `${title} ${section}`.toLowerCase()
  const source = sourceFromRow(row, category)

  if (category === 'grounds' || category === 'grounds_maintenance' || questionId.startsWith('gm_')) {
    return { include: true, confidence: 'category', source: category === 'grounds_maintenance' ? 'esm' : source }
  }
  if (CONFIDENT_WALKABOUT_QUESTIONS.has(questionId)) {
    return { include: true, confidence: 'estate_inspection_question', source: 'estate_inspection' }
  }
  if (category === 'esm_hedge_maintenance_rating' || /grounds maintenance/.test(blob)) {
    return { include: true, confidence: 'esm_grounds_section', source: 'esm' }
  }
  if (/play areas/.test(blob) && (category.startsWith('esm') || source === 'esm')) {
    return { include: true, confidence: 'esm_play_areas', source: 'esm' }
  }
  if (questionId === 'ew_it_discarded_items_gardens') {
    return { include: false, confidence: 'not_grounds', source: 'estate_inspection' }
  }
  const freeText = questionId.startsWith('ew_chk_') || /^walkabout\b/i.test(title)
  if (freeText && /grounds|hedge|shrub|weed|grass|garden|play area|bramble/.test(blob)) {
    return { include: false, confidence: 'unconfident', source: 'estate_inspection' }
  }
  return { include: false, confidence: 'no', source }
}

export function isCleaningService(row = {}) {
  const category = categoryKey(row.category)
  if (['cleaning', 'internal_cleaning', 'external_cleaning'].includes(category)) return true
  if (['esm_noticeboards_rating', 'esm_storage_areas_rating', 'esm_drying_areas'].includes(category)) return true
  const blob = `${row.title || ''} ${row.section_name || ''}`.toLowerCase()
  if (/internal cleaning|external cleaning/.test(blob) && !groundsMaintenanceMatch(row).include) return true
  return false
}

export function matchesServiceFilter(row, service) {
  const selected = String(service || 'all').trim().toLowerCase()
  if (!selected || selected === 'all') return true
  if (selected === 'cleaning') return isCleaningService(row)
  if (selected === 'grounds') return groundsMaintenanceMatch(row).include
  return true
}

export function matchesGroundsSource(row, source) {
  const selected = String(source || 'all').trim().toLowerCase()
  if (!selected || selected === 'all') return true
  return groundsMaintenanceMatch(row).source === selected
}
