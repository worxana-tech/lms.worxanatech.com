import { dateInIndia } from '../lib/dates'

// Plain-language summaries of a course's schedule rules, shared by staff and learner pages.

export function weeklyEffort(hours) {
  if (hours === null || hours === undefined || hours === '') return null
  const value = Number(hours)
  return `${Number.isInteger(value) ? value : value.toFixed(1)} h a week`
}

// How long a new enrolment lasts, or null when the course has not chosen yet.
export function accessSummary(course) {
  if (course.access_mode === 'date' && course.access_until) return `Access until ${dateInIndia(course.access_until)}`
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
