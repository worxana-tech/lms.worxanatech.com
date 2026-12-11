export function learningPathUrl({ view, path, status } = {}) {
  const query = new URLSearchParams()
  if (view) query.set('view', view)
  if (path) query.set('path', path)
  if (status) query.set('status', status)
  return '/dashboard/paths' + (query.size ? '?' + query.toString() : '')
}
