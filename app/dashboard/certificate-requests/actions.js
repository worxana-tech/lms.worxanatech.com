'use server'

import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'

export async function decideRequest(request, approve, form) {
  if (!isRecordId(request)) redirect('/dashboard/certificate-requests?status=invalid')
  const { client } = await requireCourseStaff(true)
  const note = String(form.get('note') ?? '').trim()
  if (note.length > 500) redirect('/dashboard/certificate-requests?status=invalid')
  const { error } = await client.rpc('decide_certificate_request', { request, approve, note: note || null })
  redirect('/dashboard/certificate-requests?status=' + (error ? (error.code === '22023' ? 'stale' : 'error') : approve ? 'approved' : 'declined'))
}
