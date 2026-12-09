'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession, requireSuperAdmin } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'
import { isIsoDate } from '../../../lib/dates'

const checkoutErrors = {
  'Enter a valid coupon code': 'coupon-invalid',
  'This coupon is not available': 'coupon-invalid',
  'This coupon belongs to another learner': 'coupon-personal',
  'This coupon cannot be used yet': 'coupon-early',
  'This coupon has expired': 'coupon-expired',
  'This coupon does not apply to this purchase': 'coupon-scope',
  'This coupon has reached its usage limit': 'coupon-limit',
}

async function checkout(course, lesson, form) {
  if (!isRecordId(course) || (lesson && !isRecordId(lesson))) notFound()
  const { client } = await requireLearnerSession(true)
  const code = String(form?.get('coupon') ?? '').trim()
  if (code.length > 32) redirect(`/courses/${course}?order=coupon-invalid`)
  const { data: id, error } = await client.rpc('start_checkout', { course, lesson, code: code || null })
  const status = checkoutErrors[error?.message] ?? 'unavailable'
  redirect(error || !id ? `/courses/${course}?order=${status}` : `/dashboard/orders/${id}`)
}

export async function startOrder(course, form) {
  await checkout(course, null, form)
}

export async function startLessonOrder(course, lesson, form) {
  await checkout(course, lesson, form)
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
    if (!amount || !/^[A-Z0-9][A-Z0-9-]{5,79}$/i.test(bankReference) || !reason || reason.length > 500 || !isIsoDate(bank_date)) redirect(`${path}?status=invalid`)
    result = await client.rpc('record_dated_bank_event', {
      order_reference: order, kind: action, bank_reference: bankReference, amount, reason, bank_date,
    })
  }
  const status = result.error?.message === 'Bank transaction date must be on or after the order date'
    ? 'bank-date' : result.error?.message === 'The learner needs active course access for this lesson'
      ? 'course-inactive' : result.error ? 'error' : 'saved'
  redirect(`${path}?status=${status}`)
}

export async function closeOrder(order, outcome, form) {
  if (!isRecordId(order) || !['cancelled', 'failed'].includes(outcome)) notFound()
  const { client, role } = await requireLearnerSession(true)
  const path = `/dashboard/orders/${order}`
  const reason = String(form.get('reason') ?? '').trim()
  if (!reason || reason.length > 500) redirect(`${path}?status=invalid`)
  const { error } = await client.rpc('close_pending_order', { order_reference: order, outcome, reason })
  redirect(`${path}?status=${error ? 'error' : role === 'super_admin' ? 'saved' : 'requested'}`)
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
