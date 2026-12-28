export function courseEditorUrl(course, { view = 'lessons', lesson, batch, status, topic, part } = {}) {
  const base = '/dashboard/courses/' + course
  const query = new URLSearchParams()
  if (view !== 'lessons') query.set('view', view)
  if (topic) query.set('topic', topic)
  if (part) query.set('part', part)
  if (lesson) query.set('lesson', lesson)
  if (batch) query.set('batch', batch)
  if (status) query.set('status', status)
  return query.size ? base + '?' + query.toString() : base
}
