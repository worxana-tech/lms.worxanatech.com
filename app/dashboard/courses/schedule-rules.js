// Mirrors the schedule part of public.course_setup_problems() so the editor can show what is left.
export function scheduleChecklist(course, now = Date.now(), batchCount = 0) {
  const set = value => value !== null && value !== undefined && value !== ''
  const items = [
    { label: 'Course language', done: set(course.language) },
    { label: 'Total hours', done: set(course.duration_minutes) },
    { label: 'Weekly effort', done: set(course.weekly_effort_hours) },
    { label: 'Lesson order', done: set(course.lesson_order) },
    { label: 'How lessons are released', done: set(course.lesson_release) },
    { label: 'When the Join button appears', done: set(course.join_window_minutes) },
    { label: 'How long recordings stay available', done: set(course.recording_access) },
    { label: 'How learners join', done: set(course.enrolment_kind) },
  ]
  if (course.enrolment_kind === 'batches') items.push({ label: 'At least one batch', done: batchCount > 0 })
  items.push({ label: 'Access period', done: set(course.access_mode) })
  if (course.access_mode === 'date' && course.access_until && Date.parse(course.access_until) <= now) {
    items.push({ label: 'Access end date has passed', done: false })
  }
  items.push({ label: 'What learners keep after access ends', done: set(course.after_expiry) })
  return items
}

export const RELEASE_LABELS = {
  all: 'All lessons at once',
  date: 'On a date and time set per lesson',
  days: 'A set number of days after enrolment',
}
