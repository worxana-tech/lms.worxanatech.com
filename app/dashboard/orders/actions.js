'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff, requireLearnerSession } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'
import { isIsoDate } from '../../../lib/dates'

export async function startOrder(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { data: id, error } = await client.rpc('start_course_order', { course })
  redirect(error || !id ? `/courses/${course}?order=unavailable` : `/dashboard/orders/${id}`)
}

export async function changeOrder(order, action, form) {
  if (!isRecordId(order) || !['approve', 'payment', 'refund'].includes(action)) notFound()
  const { client, role } = await requireCourseStaff(true)
  if (role !== 'super_admin') notFound()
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
    ? 'bank-date' : result.error ? 'error' : 'saved'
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
