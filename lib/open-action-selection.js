/**
 * Which issue the Issues / Actions page should open.
 * A link to a specific action stays on that action even when the current
 * filter or the loaded list does not include it. With no link, a wide layout
 * opens the first visible issue.
 */
export function chooseOpenActionId({
  linkedActionId = '',
  currentId = '',
  visibleIds = [],
  wideLayout = false,
} = {}) {
  const linked = String(linkedActionId || '').trim()
  const current = String(currentId || '').trim()
  const visible = new Set((Array.isArray(visibleIds) ? visibleIds : []).filter(Boolean))
  if (linked) {
    if (!current || current === linked || !visible.has(current)) return linked
    return current
  }
  if (current && visible.has(current)) return current
  if (wideLayout && visibleIds.length > 0) return visibleIds[0]
  return ''
}

/**
 * Keep a linked issue selected when a filter hides it.
 * Otherwise keep the current selection, or the first issue still in view.
 */
export function chooseFilteredActionId({
  selectedId = '',
  linkedActionId = '',
  filteredIds = [],
} = {}) {
  const selected = String(selectedId || '').trim()
  const linked = String(linkedActionId || '').trim()
  const filtered = Array.isArray(filteredIds) ? filteredIds.filter(Boolean) : []
  if (!selected) return ''
  if (linked && selected === linked) return selected
  if (filtered.includes(selected)) return selected
  if (linked) return linked
  return filtered[0] || ''
}
