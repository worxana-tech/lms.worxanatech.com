'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireSuperAdmin } from '../../../lib/course-access'
import { isIsoDate } from '../../../lib/dates'

const problems = {
  course: { error: 'Choose a course.', field: 'course' },
  reason: { error: 'Enter a reason, up to 500 characters.', field: 'reason' },
  expiry: { error: 'Enter a real date, or leave it empty.', field: 'expiry' },
  issue: { error: 'The learner does not yet meet the certificate requirements.', field: 'course' },
  failed: { error: 'The change could not be saved. Check the learner and course access rules.' },
}

// Answers with the problem so the form keeps what was typed; a saved change returns to the tab it was made on.
export async function manageLearner(learner, action, form) {
  if (!isRecordId(learner) || !['grant', 'revoke', 'restore', 'issue', 'expiry', 'activate', 'deactivate'].includes(action)) notFound()
  const { client } = await requireSuperAdmin(true)
  const tab = ['issue', 'activate', 'deactivate'].includes(action) ? 'account' : 'courses'
  const reason = String(form.get('reason') ?? '').trim()
  let response
  if (action === 'activate' || action === 'deactivate') {
    if (!reason || reason.length > 500) return problems.reason
    response = await client.rpc('set_account_active', { target: learner, active: action === 'activate', reason })
  } else {
    const course = form.get('course')
    if (!isRecordId(course)) return problems.course
    if (action !== 'issue' && (!reason || reason.length > 500)) return problems.reason
    if (action === 'issue') {
      response = await client.rpc('issue_course_certificate', { course, learner })
      if (response.data) redirect(`/dashboard/certificates/${response.data}`)
    } else if (action === 'revoke') {
      response = await client.rpc('revoke_course_access', { course, learner, reason })
    } else if (action === 'restore') {
      response = await client.rpc('staff_restore_paid_access', { course, learner, reason })
    } else if (action === 'expiry') {
      const date = form.get('expiry')
      if (date && !isIsoDate(date)) return problems.expiry
      response = await client.rpc('set_enrolment_expiry', { course, learner, expiry: date ? `${date}T23:59:59.999+05:30` : null, reason })
    } else {
      const { data } = await client.rpc('staff_people', { ids: [learner] })
      if (!data?.[0]?.email) notFound()
      response = await client.rpc('grant_course_access', { course, learner_email: data[0].email, reason })
    }
  }
  if (response.error) return action === 'issue' ? problems.issue : problems.failed
  redirect(`/dashboard/learners/${learner}?tab=${tab}&result=saved`)
}
