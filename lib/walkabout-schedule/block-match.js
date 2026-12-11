import { normPostcode, normText } from './normalise.js'

/**
 * Link a schedule address to an existing block.
 * A postcode disagreement is left unmatched so two different blocks are not joined.
 */
export function matchBlock(address, postcode, blocks = []) {
  const name = normText(address)
  const code = normPostcode(postcode)
  if (!name) return { blockId: null, method: 'unmatched' }
  const active = (blocks || []).filter((block) => block && block.active !== false && block.id)
  const exact = code
    ? active.filter((block) => normText(block.name) === name && normPostcode(block.postcode) === code)
    : []
  if (exact.length === 1) return { blockId: exact[0].id, method: 'name_and_postcode' }
  if (exact.length > 1) return { blockId: null, method: 'ambiguous' }

  const sameName = active.filter((block) => normText(block.name) === name)
  if (sameName.length === 1) {
    const catalogueCode = normPostcode(sameName[0].postcode)
    if (code && catalogueCode && code !== catalogueCode) {
      return {
        blockId: null,
        method: 'postcode_conflict',
        cataloguePostcode: sameName[0].postcode || '',
      }
    }
    return { blockId: sameName[0].id, method: 'name_only' }
  }
  if (sameName.length > 1) return { blockId: null, method: 'ambiguous_name' }
  return { blockId: null, method: 'unmatched' }
}

export function matchBlockById(blockId, blocks = []) {
  const id = String(blockId || '').trim()
  if (!id) return { blockId: null, method: 'unmatched', sourceBlockRef: null }
  const found = (blocks || []).find((block) => block && String(block.id) === id)
  if (!found) return { blockId: null, method: 'unknown_block_id', sourceBlockRef: id }
  if (found.active === false) return { blockId: null, method: 'inactive_block', sourceBlockRef: id }
  return { blockId: found.id, method: 'block_id', sourceBlockRef: id }
}
