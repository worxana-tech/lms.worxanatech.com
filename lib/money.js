export function parseInr(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function formatInr(paise) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100)
}

export function orderPayments(order) {
  const received = Number(order.paid_at ? order.received_paise ?? order.amount_paise : 0)
  const refunded = Number(order.refunded_paise ?? 0)
  return { received, refunded, held: received - refunded }
}

export function underpaymentBalance(order) {
  if (order.status !== 'paid' || !order.paid_at) return 0
  return Math.max(0, order.amount_paise - orderPayments(order).held)
}

export function overpaymentBalance(order) {
  if (order.status !== 'paid' || !order.paid_at) return 0
  return Math.max(0, orderPayments(order).held - order.amount_paise)
}

export function checkoutTax(subtotal, basisPoints = 0) {
  return Math.round(subtotal * basisPoints / 10000)
}

export function coursePrice(course, returning) {
  if (!returning || !course.returning_price_kind) return course.price_paise
  if (course.returning_price_kind === 'fixed') return course.returning_price_value
  return course.price_paise - Math.round(course.price_paise * course.returning_price_value / 10000)
}

export const orderStatus = {
  pending: 'Waiting for payment confirmation',
  paid: 'Paid · awaiting approval',
  approved: 'Access approved',
  refunded: 'Refunded',
  failed: 'Payment failed',
  cancelled: 'Cancelled',
}

export function orderDisplayStatus(order) {
  if (order.status === 'pending') {
    if (order.cancellation_requested_at) return 'Cancellation requested'
    if (order.payment_due_at && Date.parse(order.payment_due_at) <= Date.now()) return 'Payment window expired'
  }
  if (underpaymentBalance(order) > 0) return 'Partially paid'
  if (overpaymentBalance(order) > 0) return 'Reconciliation required'
  if (order.status === 'approved' && order.refunded_paise > 0 && order.refunded_paise < order.amount_paise) {
    return 'Partially refunded'
  }
  return orderStatus[order.status]
}
