const HOUR = 3600000

// When a live session's Join button is shown. windowMinutes is the course's "minutes before"
// rule; null means the course predates the rule, so the link stays visible as it always was.
// Sessions saved before end times were required count as one hour long.
export function joinState({ startsAt, endsAt, windowMinutes, now = Date.now() }) {
  if (!startsAt) return { state: 'open' }
  const start = Date.parse(startsAt)
  const closesAt = endsAt ? Date.parse(endsAt) : start + HOUR
  if (windowMinutes === null || windowMinutes === undefined) return { state: 'open', closesAt }
  const opensAt = start - windowMinutes * 60000
  if (now >= closesAt) return { state: 'ended', opensAt, closesAt }
  if (now < opensAt) return { state: 'early', opensAt, closesAt }
  return { state: 'open', opensAt, closesAt }
}

// The moment a live session's recording stops being available, or null when it lasts as long
// as course access. Mirrors public.read_lesson_recording().
export function recordingUntil({ startsAt, endsAt }, course) {
  if (!startsAt || course?.recording_access !== 'days' || !course.recording_days) return null
  const end = endsAt ? Date.parse(endsAt) : Date.parse(startsAt) + HOUR
  return end + course.recording_days * 24 * HOUR
}
