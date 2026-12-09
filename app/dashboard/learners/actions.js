'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { isIsoDate } from '../../../lib/dates'

export async function manageLearner(learner, action, form) {
  if (!isRecordId(learner) || !['grant', 'revoke', 'restore', 'issue', 'expiry', 'activate', 'deactivate'].includes(action)) notFound()
  const { client, role } = await requireCourseStaff(true)
  const path = `/dashboard/learners/${learner}`
  const reason = String(form.get('reason') ?? '').trim()
  let response
  if (action === 'activate' || action === 'deactivate') {
    if (role !== 'super_admin') notFound()
    if (!reason || reason.length > 500) redirect(`${path}?result=invalid`)
    response = await client.rpc('set_account_active', { target: learner, active: action === 'activate', reason })
  } else {
    const course = form.get('course')
    if (!isRecordId(course) || (action !== 'issue' && (!reason || reason.length > 500))) redirect(`${path}?result=invalid`)
    if (action === 'issue') {
      response = await client.rpc('issue_course_certificate', { course, learner })
      if (response.data) redirect(`/dashboard/certificates/${response.data}`)
    } else if (action === 'revoke') {
      response = await client.rpc('revoke_course_access', { course, learner, reason })
    } else if (action === 'restore') {
      response = await client.rpc('staff_restore_paid_access', { course, learner, reason })
    } else if (action === 'expiry') {
      const date = form.get('expiry')
      if (date && !isIsoDate(date)) redirect(`${path}?result=invalid`)
      response = await client.rpc('set_enrolment_expiry', { course, learner, expiry: date ? `${date}T23:59:59.999+05:30` : null, reason })
    } else {
      const { data } = await client.rpc('staff_people', { ids: [learner] })
      if (!data?.[0]?.email) notFound()
      response = await client.rpc('grant_course_access', { course, learner_email: data[0].email, reason })
    }
  }
  redirect(`${path}?result=${response.error ? (action === 'issue' ? 'ineligible' : 'error') : 'saved'}`)
}
