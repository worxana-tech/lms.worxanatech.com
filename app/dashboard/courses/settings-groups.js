import { createHash } from 'node:crypto'
import { dateInIndia } from '../../../lib/dates.js'

export const noticeRules = [
  ['notify_class', 'Class reminder', 'reminder_minutes', 'Minutes before class', 5, 1440],
  ['notify_lesson', 'New lesson notice'],
  ['notify_access', 'Access ending notice', 'warning_days', 'Days before access ends', 1, 60],
  ['notify_results', 'Results notice'],
  ['notify_certificate', 'Certificate notice'],
]

export const groups = {
  schedule: ['Schedule and access', {
    language: 'Language', weekly_effort_hours: 'Weekly effort (hours)', duration_minutes: 'Total hours',
    lesson_order: 'Lesson order', lesson_release: 'When lessons become available', join_window_minutes: 'When the Join button appears',
    recording_access: 'Recordings stay available', recording_days: 'Days after the class', access_mode: 'How long does access last?',
    default_access_days: 'Days of access', access_until: 'Access ends on', access_after_end_days: 'Days after the batch ends',
    after_expiry: 'When access ends, the learner keeps', enrolment_kind: 'How learners join',
  }],
  certificate: ['Certificate', {
    certificate_enabled: 'Does this course award a certificate?', certificate_lessons: 'Lessons completed (%)', certificate_attendance: 'Live sessions attended (%)',
    certificate_quiz: 'Quizzes', certificate_min_score: 'Minimum score (%)', certificate_issue: 'How is the certificate issued?',
    certificate_valid_months: 'Valid for (months)', certificate_result_display: 'Score or grade', certificate_grades: 'Grade bands',
    certificate_show_hours: 'Show course hours', certificate_signatory_name: 'Signatory name', certificate_signatory_title: 'Signatory title',
    certificate_signature_path: 'Signature image', certificate_note: 'Custom line',
  }],
  notifications: ['Notifications', Object.fromEntries(noticeRules.flatMap(([field, label, extra, title]) =>
    extra ? [[field, label], [extra, title]] : [[field, label]]))],
}

const choices = {
  lesson_order: { free: 'Any order', sequential: 'In order' },
  lesson_release: { all: 'All at once', date: 'On a date and time', days: 'Days after enrolment' },
  recording_access: { access: 'Until course access ends', days: 'For a set number of days after each class' },
  access_mode: { days: 'A number of days', date: 'Until a fixed date', batch_end: 'Until the batch ends, plus some days' },
  after_expiry: { results: 'Results and certificate only', read: 'Read-only lessons' },
  enrolment_kind: { open: 'Any time', batches: 'In batches' },
  certificate_issue: { auto: 'Automatically', claim: 'Learner claims it', approve: 'Staff approve each one' },
  certificate_quiz: { none: 'No quiz needed', if_configured: 'Pass the final quiz once one is published',
    required: 'Pass the final quiz', all: 'Pass every graded quiz' },
  certificate_result_display: { none: 'Neither', score: 'Score', grade: 'Grade', both: 'Score and grade' },
}

export function displaySetting(field, value, incoming = false) {
  if (value == null) return 'Not chosen'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (field === 'duration_minutes') {
    const hours = Math.floor(value / 60)
    const minutes = value % 60
    return [hours && hours + ' h', minutes && minutes + ' min'].filter(Boolean).join(' ')
  }
  if (field === 'weekly_effort_hours') return Number(value) + ' h'
  if (field === 'join_window_minutes') return value === 0 ? 'At the start of class' : value + ' min before'
  if (field === 'reminder_minutes') return value + ' min'
  if (['recording_days', 'default_access_days', 'access_after_end_days', 'warning_days'].includes(field)) {
    return value + (value === 1 ? ' day' : ' days')
  }
  if (field === 'access_until') return dateInIndia(value)
  if (field === 'certificate_signature_path') return incoming ? 'New independent copy' : 'Current signature'
  if (field === 'certificate_grades') return value.map(band => band.label + ' (' + band.min + '%)').join(', ') || 'No bands'
  if (field === 'certificate_valid_months') return value === 0 ? 'Never expires' : value + (value === 1 ? ' month' : ' months')
  if (field === 'certificate_min_score' && Number(value) === 0) return 'No minimum'
  if (['certificate_min_score', 'certificate_lessons', 'certificate_attendance'].includes(field)) return value + '%'
  return choices[field]?.[value] ?? String(value)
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
