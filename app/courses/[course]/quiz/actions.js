'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { answerFromForm, loadQuizAttempt } from '../../../../lib/quiz-attempt'

const quizPage = (course, quiz, status) => `/courses/${course}/quiz/${quiz}${status ? `?status=${status}` : ''}`

export async function startQuiz(course, quiz) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('start_quiz_attempt', { quiz })
  if (error?.code === '42501') notFound()
  redirect(quizPage(course, quiz, error ? 'start-error' : null))
}

// Saves one answer as the learner works. Returns feedback when the quiz shows results after each question.
export async function saveAnswer(sitting, question, answer, advance = false) {
  if (!isRecordId(sitting) || !isRecordId(question)) return { error: 'invalid' }
  const valid = Array.isArray(answer) ? answer.length <= 5 && answer.every(value => Number.isInteger(value) && value >= 1 && value <= 5)
    : typeof answer === 'string' && answer.length <= 2000
  if (!valid) return { error: 'invalid' }
  const { client } = await requireLearnerSession(true)
  const { data, error } = await client.rpc('save_quiz_answer', { sitting, question, answer, advance: Boolean(advance) })
  if (error) return { error: error.code === '22023' ? error.message : 'Your answer could not be saved. Check your connection.' }
  if (!advance) return { feedback: data.feedback ?? null, currentIndex: data.current_index }
  const attempt = await loadQuizAttempt(client, sitting)
  return { feedback: data.feedback ?? null, currentIndex: data.current_index, attempt: attempt.data ?? null }
}

export async function nextQuestion(sitting) {
  if (!isRecordId(sitting)) return { error: 'invalid' }
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('advance_quiz_question', { sitting })
  if (error) return { error: error.code === '22023' ? error.message : 'The next question could not load. Try again.' }
  const attempt = await loadQuizAttempt(client, sitting)
  return attempt.error ? { error: 'The next question could not load. Try again.' } : { attempt: attempt.data }
}

export async function recordFocusLoss(sitting) {
  if (!isRecordId(sitting)) return null
  const { client } = await requireLearnerSession(true)
  const { data } = await client.rpc('record_quiz_focus_loss', { sitting })
  return data ?? null
}

// Saves whatever answers the form holds (this also works without JavaScript), then submits the attempt.
export async function submitQuiz(course, quiz, sitting, form) {
  if (!isRecordId(course) || !isRecordId(quiz) || !isRecordId(sitting)) notFound()
  const { client } = await requireLearnerSession(true)
  const attempt = await loadQuizAttempt(client, sitting)
  if (attempt.error?.code === '42501') notFound()
  if (attempt.data && !attempt.data.submitted) {
    for (const question of attempt.data.questions) {
      if (question.locked || !form.has(question.id) && !form.has(`${question.id}:present`)) continue
      const answer = answerFromForm(question, form)
      const previous = JSON.stringify(question.answer ?? (Array.isArray(answer) ? [] : ''))
      if (JSON.stringify(answer) === previous) continue
      await client.rpc('save_quiz_answer', { sitting, question: question.id, answer, advance: false })
    }
  }
  const { error } = await client.rpc('submit_quiz_attempt', { sitting })
  if (error?.code === '42501') notFound()
  const status = !error ? 'submitted' : /expired/.test(error.message) ? 'expired' : /changed/.test(error.message) ? 'changed' : 'submit-error'
  redirect(quizPage(course, quiz, status))
}

export async function claimCertificate(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { data, error } = await client.rpc('issue_course_certificate', { course })
  redirect(error || !data ? `/courses/${course}?certificate=ineligible` : `/dashboard/certificates/${data}`)
}

export async function requestCertificate(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('request_course_certificate', { course })
  redirect(`/courses/${course}?certificate=${error ? 'request-error' : 'requested'}#certificate-title`)
}
