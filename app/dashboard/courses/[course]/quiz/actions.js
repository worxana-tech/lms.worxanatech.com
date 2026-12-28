'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { persistStep } from '../../setup-server'

const text = (form, field) => String(form.get(field) ?? '').trim()

function editorPath(course, quiz, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString()
  return `/dashboard/courses/${course}/quiz${quiz ? '/' + quiz : ''}${query ? '?' + query : ''}`
}

export async function saveQuizSettings(course, quiz, topic, form) {
  return persistStep('quiz', course, quiz, topic, form)
}

export async function setQuizPublished(course, quiz, published) {
  if (!isRecordId(course) || !isRecordId(quiz) || published !== false) notFound()
  const { client } = await requireCourseStaff(true)
  const { error } = await client.from('course_quizzes').update({ published: Boolean(published) })
    .eq('course_id', course).eq('id', quiz).select('id').single()
  redirect(editorPath(course, quiz, { status: error ? (error.code === '22023' ? 'blocked' : 'error') : published ? 'published' : 'unpublished' }))
}

export async function setFinalQuiz(course, quiz, form) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  const final = form.get('final') === 'on'
  if (final) await client.from('course_quizzes').update({ is_final: false }).eq('course_id', course).eq('is_final', true).neq('id', quiz)
  const { error } = await client.from('course_quizzes').update({ is_final: final }).eq('course_id', course).eq('id', quiz).select('id').single()
  redirect(editorPath(course, quiz, { status: error ? 'error' : 'saved' }))
}

export async function deleteQuiz(course, quiz, form) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  const { data: record } = await client.from('course_quizzes').select('title').eq('course_id', course).eq('id', quiz).maybeSingle()
  if (!record || text(form, 'confirm') !== record.title) redirect(editorPath(course, quiz, { status: 'confirm-delete' }))
  const { data, error } = await client.from('course_quizzes').delete().eq('course_id', course).eq('id', quiz).select('id')
  if (error || !data?.length) redirect(editorPath(course, quiz, { status: 'delete-blocked' }))
  redirect(editorPath(course, null, { status: 'deleted' }))
}

export async function releaseResults(course, quiz, form) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  const { error } = await client.rpc('release_quiz_results', { quiz })
  if (form?.get('from') === 'marking') redirect('/dashboard/marking?status=' + (error ? 'not-released' : 'released'))
  redirect(editorPath(course, quiz, { view: 'results', status: error ? 'error' : 'released' }))
}

export async function grantAttempts(course, quiz, form) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  const learner = text(form, 'learner')
  const extra = Number(text(form, 'extra'))
  if (!isRecordId(learner) || !Number.isInteger(extra) || extra < 1 || extra > 20) {
    redirect(editorPath(course, quiz, { view: 'results', status: 'invalid' }))
  }
  const { error } = await client.rpc('grant_quiz_attempts', { quiz, learner, extra })
  redirect(editorPath(course, quiz, { view: 'results', status: error ? 'error' : 'granted' }))
}
