'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'

export async function submitQuiz(course, submission, form) {
  if (!isRecordId(course) || !isRecordId(submission)) notFound()
  const { client } = await requireLearnerSession(true)
  const answers = Object.create(null)
  for (const [question, choice] of form) {
    if (isRecordId(question) && typeof choice === 'string' && /^[1-5]$/.test(choice)) {
      const selected = answers[question] ?? []
      if (!selected.includes(choice)) selected.push(choice)
      answers[question] = selected
    }
  }
  const { data, error } = await client.rpc('submit_course_quiz', { course, submission, answers })
  if (error?.code === '42501') notFound()
  const status = error?.message === 'The timed attempt has expired or was not started' ? 'expired' : error || !data ? 'error' : 'scored'
  redirect(`/courses/${course}/quiz?status=${status}`)
}

export async function startTimedQuiz(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('start_timed_quiz', { course })
  if (error?.code === '42501') notFound()
  redirect(`/courses/${course}/quiz${error ? '?status=error' : ''}`)
}

export async function claimCertificate(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { data, error } = await client.rpc('issue_course_certificate', { course })
  redirect(error || !data ? `/courses/${course}?certificate=ineligible` : `/dashboard/certificates/${data}`)
}
