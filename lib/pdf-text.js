// The built-in PDF fonts only cover Windows-1252. Swap the few characters we use and drop the rest.
const cp1252 = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')
export function pdfSafe(value) {
  return String(value ?? '').replaceAll('₹', 'INR ').replace(/[\u2010-\u2012]/g, '-').replace(/\s/g, ' ')
    .split('').filter(ch => { const c = ch.charCodeAt(0); return (c >= 32 && c <= 126) || (c >= 160 && c <= 255) || cp1252.has(ch) })
    .join('').replace(/ {2,}/g, ' ').trim()
}

// A holder name the built-in fonts can draw exactly, or null (for example a name in Telugu script).
export function printableName(name) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim()
  return clean && pdfSafe(clean) === clean ? clean : null
}
