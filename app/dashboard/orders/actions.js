'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession, requireSuperAdmin } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'
import { isIsoDate } from '../../../lib/dates'
import { batchStatus } from '../../../lib/checkout-messages'

const checkoutErrors = {
  'Enter a valid coupon code': 'coupon-invalid',
  'This coupon is not available': 'coupon-invalid',
  'This coupon belongs to another learner': 'coupon-personal',
  'This coupon cannot be used yet': 'coupon-early',
  'This coupon has expired': 'coupon-expired',
  'This coupon does not apply to this purchase': 'coupon-scope',
  'This coupon has reached its usage limit': 'coupon-limit',
  'Coupons can only be changed on open, unpaid orders': 'coupon-closed',
  'This order needs a fresh quote before a coupon can be applied': 'coupon-requote',
}

const reconciliationErrors = {
  'Bank transaction date must be on or after the order date': 'bank-date',
  'Choose the payment to refund': 'refund-credit',
  'Invalid refund amount, date or order stage': 'refund-amount',
  'Reconcile the verified amount before approving access': 'reconciliation',
  'The learner needs active course access for this lesson': 'course-inactive',
}

async function checkout(course, lesson, form, previousOrder) {
  if (!isRecordId(course) || (lesson && !isRecordId(lesson))) notFound()
  const { client } = await requireLearnerSession(true)
  const code = String(form?.get('coupon') ?? '').trim()
  if (code.length > 32) redirect(`/courses/${course}?order=coupon-invalid`)
  const batch = String(form?.get('batch') ?? '')
  if (batch && !isRecordId(batch)) redirect(`/courses/${course}?order=batch-required#batch-title`)
  const { data: id, error } = await client.rpc('start_checkout', { course, lesson, code: code || null, batch: batch || null })
  const batchProblem = error && batchStatus(error.message)
  if (batchProblem) redirect(`/courses/${course}?order=${batchProblem}#batch-title`)
  const status = Object.hasOwn(checkoutErrors, error?.message) ? checkoutErrors[error.message] : 'unavailable'
  if (error || !id) redirect(`/courses/${course}?order=${status}`)
  redirect(`/dashboard/orders/${id}${previousOrder && previousOrder !== id ? '?status=re-priced' : ''}`)
}

export async function startOrder(course, form) {
  await checkout(course, null, form)
}

export async function startLessonOrder(course, lesson, form) {
  await checkout(course, lesson, form)
}

export async function reopenOrder(order, course, lesson) {
  if (!isRecordId(order)) notFound()
  await checkout(course, lesson, null, order)
}

export async function applyOrderCoupon(order, _previousState, form) {
  if (!isRecordId(order)) notFound()
  const { client } = await requireLearnerSession(true)
  const coupon = String(form.get('coupon') ?? '').trim()
  if (!coupon || coupon.length > 32) return 'coupon-invalid'
  const { data: id, error } = await client.rpc('apply_order_coupon', { order_reference: order, code: coupon })
  if (error || !id) return Object.hasOwn(checkoutErrors, error?.message) ? checkoutErrors[error.message] : 'unavailable'
  redirect(`/dashboard/orders/${id}?status=coupon-applied`)
}

export async function changeOrder(order, action, form) {
  if (!isRecordId(order) || !['approve', 'payment', 'refund'].includes(action)) notFound()
  const { client } = await requireSuperAdmin(true)
  const path = `/dashboard/orders/${order}`
  let result
  if (action === 'approve') {
    result = await client.rpc('approve_paid_course', { order_reference: order })
  } else {
    const amount = parseInr(String(form.get('amount') ?? '').trim())
    const bankReference = String(form.get('reference') ?? '').trim()
    const reason = String(form.get('reason') ?? '').trim()
    const bank_date = form.get('bankDate')
    const refundCredit = action === 'refund' ? form.get('refundCredit') : null
    if (!amount || !/^[A-Z0-9][A-Z0-9-]{5,79}$/i.test(bankReference) || !reason || reason.length > 500 || !isIsoDate(bank_date)
      || (action === 'refund' && !isRecordId(refundCredit))) redirect(`${path}?status=invalid`)
    result = await client.rpc('record_dated_bank_event', {
      order_reference: order, kind: action, bank_reference: bankReference, amount, reason, bank_date, refund_credit: refundCredit,
    })
  }
  const status = Object.hasOwn(reconciliationErrors, result.error?.message)
    ? reconciliationErrors[result.error.message] : result.error?.code === '23505' ? 'bank-reference' : result.error ? 'error' : 'saved'
  redirect(`${path}?status=${status}`)
}

// Returns what went wrong, so the typed reason stays in the form.
export async function closeOrder(order, outcome, _previous, form) {
  if (!isRecordId(order) || !['cancelled', 'failed'].includes(outcome)) notFound()
  const { client, role } = await requireLearnerSession(true)
  const reason = String(form.get('reason') ?? '').trim()
  if (!reason || reason.length > 500) return 'invalid'
  const { error } = await client.rpc('close_pending_order', { order_reference: order, outcome, reason })
  if (error) return 'error'
  redirect(`/dashboard/orders/${order}?status=${role === 'super_admin' ? 'saved' : 'requested'}`)
}

export async function changeSpecialAccess(order, revoke, form) {
  if (!isRecordId(order)) notFound()
  const { client } = await requireSuperAdmin(true)
  const path = `/dashboard/orders/${order}`
  const reason = String(form.get('reason') ?? '').trim()
  const date = form.get('expiry')
  if (!reason || reason.length > 500 || (!revoke && !isIsoDate(date))) redirect(`${path}?status=invalid`)
  const expiry = revoke ? null : `${date}T23:59:59.999+05:30`
  const { error } = await client.rpc('set_special_order_access', { order_reference: order, expiry, revoke_access: revoke, reason })
  redirect(`${path}?status=${error ? 'special-access-error' : 'saved'}`)
}
