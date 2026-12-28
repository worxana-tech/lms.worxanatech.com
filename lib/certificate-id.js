const id = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const whole = new RegExp(`^${id}$`, 'i')
const inLink = new RegExp(`/certificates/(${id})(?![0-9a-z-])`, 'i')

// Reads a certificate ID typed on its own or inside a pasted link. The link itself is never opened.
export function certificateId(text) {
  const typed = typeof text === 'string' ? text.trim() : ''
  if (!typed || typed.length > 500) return null
  return (whole.test(typed) ? typed : typed.match(inLink)?.[1])?.toLowerCase() ?? null
}
