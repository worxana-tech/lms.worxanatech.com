export const checkoutMessages = short => ({
  unavailable: 'This order could not be opened. Contact ' + short + ' if you need help.',
  'coupon-invalid': 'Enter a valid coupon code.',
  'coupon-personal': 'This coupon is for another learner.',
  'coupon-early': 'This coupon cannot be used yet.',
  'coupon-expired': 'This coupon has expired.',
  'coupon-scope': 'This coupon does not apply to this purchase.',
  'coupon-limit': 'This coupon has reached its usage limit.',
  'coupon-closed': 'Coupons can only be changed on open, unpaid orders.',
  'coupon-requote': 'This order needs a fresh quote before a coupon can be applied.',
  'batch-required': 'Choose a batch to enrol in.',
  'batch-full': 'That batch has just filled up. Choose another batch, or join its waitlist if it has one.',
  'batch-closed': 'That batch is not taking enrolments right now. Choose another batch.',
  'waitlist-joined': 'You’re on the waitlist. If a seat frees up, it is held for you and you’ll get a notification.',
  'waitlist-left': 'You have left the waitlist.',
  'waitlist-seats': 'Seats are available in that batch, so you can enrol straight away.',
  'waitlist-error': 'The waitlist could not be updated. Try again.',
})

// Batch errors from enrolment and checkout that the learner can act on; anything else is "unavailable".
export function batchStatus(message) {
  return message === 'Choose a batch' ? 'batch-required'
    : message === 'This batch is full' ? 'batch-full'
    : ['Enrolment for this batch is not open', 'Choose a batch that is open for enrolment'].includes(message) ? 'batch-closed'
    : null
}
