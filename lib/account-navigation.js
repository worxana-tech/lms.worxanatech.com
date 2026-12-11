export function accountReturnTo(value) {
  if (typeof value !== 'string' || value.length > 1800 || /[\\\s\u0000-\u001f\u007f]/.test(value)) return ''
  const match = /^\/(?:dashboard|courses)(?:\/[a-zA-Z0-9_-]+)*\/?(?:\?[^#]*)?$/.exec(value)
  return match ? value : ''
}

export function accountPath({ mode, status, next } = {}) {
  const query = new URLSearchParams()
  if (mode && mode !== 'login') query.set('mode', mode)
  if (status) query.set('status', status)
  const destination = accountReturnTo(next)
  if (destination) query.set('next', destination)
  return query.size ? '/account?' + query : '/account'
}

export const accountReturnCookie = flow => 'worxana-return-' + flow
