export function courseEditorUrl(course, { view = 'lessons', lesson, status } = {}) {
  const base = '/dashboard/courses/' + course
  const query = new URLSearchParams()
  if (view !== 'lessons') query.set('view', view)
  if (lesson) query.set('lesson', lesson)
  if (status) query.set('status', status)
  return query.size ? base + '?' + query.toString() : base
}
