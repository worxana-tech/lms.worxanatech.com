'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff, requireLearnerSession } from '../../../lib/course-access'
import { answerFromForm, loadQuizAttempt } from '../../../lib/quiz-attempt'
import { persistStep } from '../courses/setup-server'

const setPage = (set, query = '') => `/dashboard/practice/${set}${query ? '?' + query : ''}`

// Staff: the four-step practice wizard, publishing and deleting.
export async function savePracticeSettings(set, topic, form) {
  return persistStep('practice', null, set, topic, form)
}

export async function unpublishPractice(set) {
  if (!isRecordId(set)) notFound()
  const { client } = await requireCourseStaff(true)
  const { error } = await client.from('course_quizzes').update({ published: false }).is('course_id', null).eq('id', set).select('id').single()
  redirect(setPage(set, 'status=' + (error ? 'error' : 'unpublished')))
}

export async function deletePractice(set, form) {
  if (!isRecordId(set)) notFound()
  const { client } = await requireCourseStaff(true)
  const { data: record } = await client.from('course_quizzes').select('title').is('course_id', null).eq('id', set).maybeSingle()
  if (!record || String(form.get('confirm') ?? '').trim() !== record.title) redirect(setPage(set, 'status=confirm-delete'))
  const { data, error } = await client.from('course_quizzes').delete().is('course_id', null).eq('id', set).select('id')
  if (error || !data?.length) redirect(setPage(set, 'status=delete-blocked'))
  redirect('/dashboard/practice?status=deleted')
}

export async function grantPracticeRounds(set, form) {
  const learner = String(form.get('learner') ?? '')
  const extra = Number(form.get('extra'))
  if (!isRecordId(set) || !isRecordId(learner) || !Number.isInteger(extra) || extra < 1 || extra > 20) notFound()
  const { client } = await requireCourseStaff(true)
  const { error } = await client.rpc('grant_quiz_attempts', { quiz: set, learner, extra })
  redirect(setPage(set, 'view=results&status=' + (error ? 'error' : 'granted')))
}

// Learners: start a round, finish it, and practise the questions they missed.
export async function startPractice(set) {
  if (!isRecordId(set)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('start_quiz_attempt', { quiz: set })
  if (error?.code === '42501') notFound()
  redirect(setPage(set, error ? 'status=start-error' : ''))
}

export async function practiseMissed(set, previous) {
  if (!isRecordId(set) || !isRecordId(previous)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('start_practice_round', { quiz: set, previous })
  if (error?.code === '42501') notFound()
  redirect(setPage(set, error ? 'status=start-error' : ''))
}

export async function submitPractice(set, sitting, form) {
  if (!isRecordId(set) || !isRecordId(sitting)) notFound()
  const { client } = await requireLearnerSession(true)
  const attempt = await loadQuizAttempt(client, sitting)
  if (attempt.error?.code === '42501') notFound()
  if (attempt.data && !attempt.data.submitted) {
    for (const question of attempt.data.questions) {
      if (question.locked || (!form.has(question.id) && !form.has(`${question.id}:present`))) continue
      const answer = answerFromForm(question, form)
      const previous = JSON.stringify(question.answer ?? (Array.isArray(answer) ? [] : ''))
      if (JSON.stringify(answer) === previous) continue
      await client.rpc('save_quiz_answer', { sitting, question: question.id, answer, advance: false })
    }
  }
  const { error } = await client.rpc('submit_quiz_attempt', { sitting })
  if (error?.code === '42501') notFound()
  if (!error) redirect(setPage(set, 'round=' + sitting))
  redirect(setPage(set, 'status=' + (/expired/.test(error.message) ? 'expired' : /changed/.test(error.message) ? 'changed' : 'submit-error')))
}
