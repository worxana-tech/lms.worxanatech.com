// A page description for search results: one line, cut at a word.
export function shortDescription(text, limit = 155) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= limit) return line || undefined
  const cut = line.slice(0, limit - 1)
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,;:.–-]+$/, '') + '…'
}
