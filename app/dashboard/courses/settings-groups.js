import { createHash } from 'node:crypto'

export const noticeRules = [
  ['notify_class', 'Class reminder', 'reminder_minutes', 'Minutes before class', 5, 1440],
  ['notify_lesson', 'New lesson notice'],
  ['notify_access', 'Access ending notice', 'warning_days', 'Days before access ends', 1, 60],
  ['notify_results', 'Results notice'],
  ['notify_certificate', 'Certificate notice'],
]

export const groups = {
  schedule: ['Schedule and access', {
    language: 'Language', weekly_effort_hours: 'Weekly effort (hours)', duration_minutes: 'Duration (minutes)',
    lesson_order: 'Lesson order', lesson_release: 'Lesson release', join_window_minutes: 'Join window (minutes)',
    recording_access: 'Recording access', recording_days: 'Recording days', access_mode: 'Access period',
    default_access_days: 'Days of access', access_until: 'Access until', access_after_end_days: 'Days after batch ends',
    after_expiry: 'After expiry', enrolment_kind: 'Enrolment',
  }],
  certificate: ['Certificate', {
    certificate_enabled: 'Award a certificate', certificate_lessons: 'Lessons (%)', certificate_attendance: 'Attendance (%)',
    certificate_quiz: 'Required quizzes', certificate_min_score: 'Minimum score (%)', certificate_issue: 'Issue method',
    certificate_valid_months: 'Validity (months)', certificate_result_display: 'Results shown', certificate_grades: 'Grade bands',
    certificate_show_hours: 'Show hours', certificate_signatory_name: 'Signatory', certificate_signatory_title: 'Job title',
    certificate_signature_path: 'Signature image', certificate_note: 'Certificate note',
  }],
  notifications: ['Notifications', Object.fromEntries(noticeRules.flatMap(([field, label, extra, title]) =>
    extra ? [[field, label], [extra, title]] : [[field, label]]))],
}

export function selection(values) {
  return Object.keys(groups).filter(key => values.includes(key))
}

export function preview(source, target, selected) {
  const fields = selected.flatMap(key => Object.entries(groups[key][1]))
  const snapshot = course => Object.fromEntries(['id', 'title', 'status', ...fields.map(([field]) => field)]
    .map(field => [field, course[field]]))
  const expected = { expected_source: snapshot(source), expected_target: snapshot(target) }
  const digest = createHash('sha256').update(JSON.stringify(expected)).digest('hex')
  const changes = fields.filter(([field]) => JSON.stringify(source[field]) !== JSON.stringify(target[field]))
  return { changes, digest, expected }
}
