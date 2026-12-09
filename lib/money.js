export function parseInr(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function formatInr(paise) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100)
}

export const orderStatus = {
  pending: 'Waiting for payment confirmation',
  paid: 'Paid · waiting for course access',
  approved: 'Access approved',
  refunded: 'Refunded',
  failed: 'Payment failed',
  cancelled: 'Cancelled',
}
