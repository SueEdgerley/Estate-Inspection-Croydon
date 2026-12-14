export function blockOptions(blocks, query) {
  const needle = String(query || '').trim().toLowerCase()
  if (!needle) return []
  const compact = needle.replace(/\s+/g, '')
  return (blocks || [])
    .filter((block) => block && block.id && block.active !== false)
    .filter((block) => {
      const name = String(block.name || '').toLowerCase()
      const postcode = String(block.postcode || '').toLowerCase()
      return name.includes(needle)
        || postcode.includes(needle)
        || postcode.replace(/\s+/g, '').includes(compact)
    })
    .sort((a, b) => (
      String(a.name).localeCompare(String(b.name), 'en', { numeric: true })
      || String(a.postcode || '').localeCompare(String(b.postcode || ''))
    ))
}
