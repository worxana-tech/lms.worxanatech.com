const indiaDateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})
const indiaDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'long', timeZone: 'Asia/Kolkata',
})

export function dateTimeInIndia(value) {
  return indiaDateTime.format(new Date(value))
}

export function dateInIndia(value) {
  return indiaDate.format(new Date(value))
}

export function indiaLocalInput(value) {
  return indiaTimestamp(value).slice(0, 16)
}

export function indiaTimestamp(value) {
  if (!value) return ''
  return new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, -1) + '+05:30'
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(value)
}
