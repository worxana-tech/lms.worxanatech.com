import { dateInIndia } from '../lib/dates.js'

// Plain-language summaries of a course's schedule rules, shared by staff and learner pages.

export function weeklyEffort(hours) {
  if (hours === null || hours === undefined || hours === '') return null
  const value = Number(hours)
  return `${Number.isInteger(value) ? value : value.toFixed(1)} h a week`
}

// How long a new enrolment lasts, or null when the course has not chosen yet.
export function accessSummary(course) {
  if (course.access_mode === 'date' && course.access_until) return `Access until ${dateInIndia(course.access_until)}`
  if (course.access_mode === 'batch_end' && course.access_after_end_days !== null && course.access_after_end_days !== undefined) {
    const days = course.access_after_end_days
    return days ? `Access until ${days} day${days === 1 ? '' : 's'} after your batch ends` : 'Access until your batch ends'
  }
  if (course.access_mode === 'days' && course.default_access_days) {
    const days = course.default_access_days
    if (days % 365 === 0) return `${days / 365} year${days === 365 ? '' : 's'} of access`
    if (days % 30 === 0 && days <= 330) return `${days / 30} month${days === 30 ? '' : 's'} of access`
    return `${days} days of access`
  }
  return null
}

export function accessEnded(course, now = Date.now()) {
  return course.access_mode === 'date' && Boolean(course.access_until) && Date.parse(course.access_until) <= now
}

export const AFTER_EXPIRY = {
  results: 'Results and certificate only',
  read: 'Read-only lessons',
}

// Batches: ISO weekdays (1 = Monday) and "HH:MM:SS" class times in India time.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function classDays(days) {
  const list = [...(days ?? [])].map(Number).sort((a, b) => a - b)
  if (list.join() === '1,2,3,4,5') return 'Mon to Fri'
  if (list.join() === '6,7') return 'Sat and Sun'
  if (list.length === 7) return 'Every day'
  return list.map(day => WEEKDAYS[day - 1]).join(', ')
}

function clock(value) {
  const [hour, minute] = String(value).split(':').map(Number)
  const suffix = hour >= 12 ? 'pm' : 'am'
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`
}

export function classTimes(start, end) {
  if (!start || !end) return ''
  const [from, to] = [clock(start), clock(end)]
  // "7:00–9:00 pm" when both are on the same side of noon.
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)}–${to} IST` : `${from}–${to} IST`
}

export const dateOnly = value => dateInIndia(value + 'T12:00:00+05:30')

export function batchDates(batch) {
  return `${dateOnly(batch.starts_on)} to ${dateOnly(batch.ends_on)}`
}
