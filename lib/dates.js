const indiaDateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})
const indiaDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'long', timeZone: 'Asia/Kolkata',
})

export function dateTimeInIndia(value) {
  return indiaDateTime.format(new Date(value))
}

const indiaTime = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })

// "5:52 pm" when the moment is today in India, otherwise the date and time.
export function whenInIndia(value, now = Date.now()) {
  const date = new Date(value)
  return indiaDay.format(date) === indiaDay.format(new Date(now)) ? indiaTime.format(date) : indiaDateTime.format(date)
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

const thisYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const otherYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

// "28 Dec", with the year only when it is not this one.
export function shortDate(value, now = Date.now()) {
  const date = new Date(value)
  return (indiaDay.format(date).slice(0, 4) === indiaDay.format(new Date(now)).slice(0, 4) ? thisYear : otherYear).format(date)
}
