export function commerceUrl({ view, coupon, learner, status } = {}) {
  const query = new URLSearchParams()
  if (view) query.set('view', view)
  if (coupon) query.set('coupon', coupon)
  if (learner) query.set('learner', learner)
  if (status) query.set('status', status)
  return '/dashboard/commerce' + (query.size ? '?' + query.toString() : '')
}
