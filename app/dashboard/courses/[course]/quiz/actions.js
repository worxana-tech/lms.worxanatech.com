'use server'

import { notFound, redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { persistStep } from '../../setup-server'
import { readQuizDocument } from '../../../../../lib/word-quiz'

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

const IMAGE_TYPES = {
  'image/jpeg': { extension: 'jpg', valid: header => header.subarray(0, 3).equals(Buffer.from([255, 216, 255])) },
  'image/png': { extension: 'png', valid: header => header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  'image/webp': { extension: 'webp', valid: header => header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP' },
  'image/gif': { extension: 'gif', valid: header => header.toString('ascii', 0, 4) === 'GIF8' },
}

export async function saveQuestion(course, quiz, id, form) {
  if (!isRecordId(course) || !isRecordId(quiz) || (id && !isRecordId(id))) notFound()
  const { client } = await requireCourseStaff(true)
  const back = status => redirect(editorPath(course, quiz, { view: 'questions', status, question: id ?? '' }))
  const kind = text(form, 'kind')
  const prompt = text(form, 'prompt')
  const position = Number(text(form, 'position'))
  const marks = Number(text(form, 'marks'))
  const explanation = text(form, 'explanation')
  const model_answer = text(form, 'model_answer')
  if (!['single', 'multiple', 'true_false', 'short_text', 'number'].includes(kind) || !prompt || prompt.length > 1000 ||
    !Number.isInteger(position) || position < 1 || position > 100 || !Number.isFinite(marks) || marks <= 0 || marks > 1000 ||
    explanation.length > 2000 || model_answer.length > 2000) back('invalid')
  let choices = []
  let correct = []
  let number_answer = null
  let number_tolerance = 0
  if (kind === 'single' || kind === 'multiple') {
    choices = [1, 2, 3, 4, 5].map(number => text(form, `choice-${number}`))
    while (choices.length && choices.at(-1) === '') choices.pop()
    correct = Array.from(new Set(form.getAll('correct').map(Number))).sort((a, b) => a - b)
    if (choices.length < 2 || choices.some(choice => !choice || choice.length > 300) ||
      correct.some(value => !Number.isInteger(value) || value < 1 || value > choices.length) ||
      (kind === 'single' && correct.length > 1)) back('invalid')
  } else if (kind === 'true_false') {
    choices = ['True', 'False']
    const answer = text(form, 'truth')
    correct = answer === 'true' ? [1] : answer === 'false' ? [2] : []
  } else if (kind === 'number') {
    const answer = text(form, 'number_answer')
    const tolerance = text(form, 'number_tolerance')
    number_answer = answer === '' ? null : Number(answer)
    number_tolerance = tolerance === '' ? 0 : Number(tolerance)
    if ((number_answer !== null && !Number.isFinite(number_answer)) || !Number.isFinite(number_tolerance) || number_tolerance < 0) back('invalid')
  }
  const record = {
    kind, prompt, position, marks: Math.round(marks * 100) / 100, choices, correct_choices: correct, number_answer, number_tolerance,
    explanation, model_answer: kind === 'short_text' ? model_answer : '', active: form.get('active') === 'on',
  }
  const image = form.get('image')
  if (image instanceof File && image.size > 0) {
    const type = IMAGE_TYPES[image.type]
    if (!type || image.size > 2097152 || !type.valid(Buffer.from(await image.slice(0, 12).arrayBuffer()))) back('invalid-image')
    const path = `${course}/${quiz}/${randomUUID()}.${type.extension}`
    const { error } = await client.storage.from('quiz-media').upload(path, image, { contentType: image.type, cacheControl: '3600' })
    if (error) back('error')
    record.image_path = path
  } else if (form.get('remove_image') === 'on') {
    record.image_path = null
  }
  const query = id
    ? client.from('quiz_questions').update(record).eq('quiz_id', quiz).eq('id', id)
    : client.from('quiz_questions').insert({ quiz_id: quiz, course_id: course, ...record })
  const { error } = await query.select('id').single()
  back(error ? (error.code === '22023' ? 'locked' : 'error') : 'saved')
}

export async function deleteQuestion(course, quiz, id) {
  if (!isRecordId(course) || !isRecordId(quiz) || !isRecordId(id)) notFound()
  const { client } = await requireCourseStaff(true)
  const { data, error } = await client.from('quiz_questions').delete().eq('quiz_id', quiz).eq('id', id).select('id')
  redirect(editorPath(course, quiz, { view: 'questions', status: error || !data?.length ? 'locked' : 'removed' }))
}

export async function previewWordQuiz(course, form) {
  if (!isRecordId(course)) notFound()
  await requireCourseStaff()
  const preview = await readQuizDocument(form.get('document'))
  return { ...preview, requestId: randomUUID() }
}

export async function importWordQuiz(course, form) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireCourseStaff(true)
  const quiz = text(form, 'quiz')
  const request_id = text(form, 'requestId')
  const import_mode = text(form, 'importMode')
  const marks = Number(text(form, 'marks'))
  if (!isRecordId(quiz)) return { errors: ['Open the quiz before importing questions.'] }
  if (!Number.isFinite(marks) || marks <= 0 || marks > 1000) return { errors: ['Enter the marks for each imported question.'] }
  const parsed = await readQuizDocument(form.get('document'))
  if (parsed.errors.length) return { errors: parsed.errors }
  if (!isRecordId(request_id) || parsed.digest !== text(form, 'digest') || !['append', 'replace'].includes(import_mode)) {
    return { errors: ['Preview the current file before importing.'] }
  }
  const questions = parsed.questions.map(({ prompt, choices, correct_choices }) => ({ prompt, choices, correct_choices }))
  const { data, error } = await client.rpc('import_quiz_file', { quiz, request_id, filename: parsed.name, import_mode, questions, marks })
  if (error) return { errors: [error.code === '22023' || error.code === 'P0002' ? error.message : 'The questions could not be imported. Try again.'] }
  return { imported: data }
}

export async function releaseResults(course, quiz) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  const { error } = await client.rpc('release_quiz_results', { quiz })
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
