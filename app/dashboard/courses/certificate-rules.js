// Mirrors public.course_setup_problems() so the editor can show what is left before publishing.
export function certificateChecklist(course) {
  const on = course.certificate_enabled === true
  const items = [{ label: 'Whether the course awards a certificate', done: course.certificate_enabled !== null && course.certificate_enabled !== undefined }]
  if (!on) return items
  const grades = Array.isArray(course.certificate_grades) ? course.certificate_grades : []
  items.push(
    { label: 'Lessons needed for the certificate', done: course.certificate_lessons !== null },
    { label: 'Live sessions needed for the certificate', done: course.certificate_attendance !== null },
    { label: 'Quizzes needed for the certificate', done: course.certificate_quiz !== null },
  )
  if (course.certificate_quiz && course.certificate_quiz !== 'none') {
    items.push({ label: 'Minimum certificate score', done: course.certificate_min_score !== null })
  }
  items.push(
    { label: 'How certificates are issued', done: course.certificate_issue !== null },
    { label: 'When certificates expire', done: course.certificate_valid_months !== null },
    { label: 'Score or grade on the certificate', done: course.certificate_result_display !== null },
  )
  if (['grade', 'both'].includes(course.certificate_result_display)) items.push({ label: 'Grade bands', done: grades.length > 0 })
  items.push({ label: 'Course hours on the certificate', done: course.certificate_show_hours !== null })
  if (course.certificate_show_hours) {
    items.push({ label: 'Course duration (shown as hours on the certificate)', done: (course.duration_minutes ?? 0) > 0 })
  }
  return items
}

export const ISSUE_LABELS = {
  auto: 'Issued automatically',
  claim: 'Learner claims it',
  approve: 'Staff approve each one',
}

export function describeExpiry(months) {
  if (months === null || months === undefined) return 'Not chosen'
  if (months === 0) return 'Never expires'
  if (months % 12 === 0) return `${months / 12} year${months === 12 ? '' : 's'}`
  return `${months} month${months === 1 ? '' : 's'}`
}
