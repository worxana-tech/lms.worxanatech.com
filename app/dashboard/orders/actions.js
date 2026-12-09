'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff, requireLearnerSession } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'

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
    if (!amount || !/^[A-Z0-9][A-Z0-9-]{5,79}$/i.test(bankReference)) redirect(`${path}?status=invalid`)
    result = await client.rpc('record_bank_event', {
      order_reference: order, kind: action, bank_reference: bankReference, amount,
    })
  }
  redirect(`${path}?status=${result.error ? 'error' : 'saved'}`)
}
