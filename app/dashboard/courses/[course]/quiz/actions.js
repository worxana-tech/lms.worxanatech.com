'use server'

import { notFound, redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { readQuizDocument } from '../../../../../lib/word-quiz'

const text = (form, field) => String(form.get(field) ?? '').trim()

export async function saveQuiz(course, form) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireCourseStaff(true)
  const path = `/dashboard/courses/${course}/quiz`
  const title = text(form, 'title')
  const pass = Number(text(form, 'pass'))
  const limit = Number(text(form, 'limit'))
  const duration = text(form, 'duration')
  const time_limit_minutes = duration ? Number(duration) : null
  if (!title || title.length > 150 || !Number.isInteger(pass) || pass < 1 || pass > 100 ||
    !Number.isInteger(limit) || limit < 1 || limit > 20 ||
    (duration && (!Number.isInteger(time_limit_minutes) || time_limit_minutes < 1 || time_limit_minutes > 240))) redirect(`${path}?status=invalid`)
  const { error } = await client.from('course_quizzes').upsert({
    course_id: course, title, pass_percent: pass, attempt_limit: limit, time_limit_minutes, published: form.get('published') === 'on',
  })
  redirect(`${path}?status=${error?.code === '22023' ? 'empty' : error ? 'error' : 'saved'}`)
}

export async function saveQuestion(course, id, form) {
  if (!isRecordId(course) || (id && !isRecordId(id))) notFound()
  const { client } = await requireCourseStaff(true)
  const path = `/dashboard/courses/${course}/quiz`
  const prompt = text(form, 'prompt')
  const position = Number(text(form, 'position'))
  const choices = [1, 2, 3, 4, 5].map(number => text(form, `choice-${number}`))
  while (choices.length && choices.at(-1) === '') choices.pop()
  const correct = Array.from(new Set(form.getAll('correct').map(Number))).sort((a, b) => a - b)
  if (!prompt || prompt.length > 1000 || !Number.isInteger(position) || position < 1 || position > 100 ||
      choices.length < 2 || choices.some(choice => !choice || choice.length > 300) ||
      !correct.length || correct.some(value => !Number.isInteger(value) || value < 1 || value > choices.length)) {
    redirect(`${path}?status=invalid`)
  }
  const record = { prompt, position, choices, correct_choices: correct, active: form.get('active') === 'on' }
  const query = id
    ? client.from('quiz_questions').update(record).eq('course_id', course).eq('id', id)
    : client.from('quiz_questions').insert({ course_id: course, ...record })
  const { error } = await query.select('id').single()
  redirect(`${path}?status=${error ? 'error' : 'saved'}`)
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
  const request_id = text(form, 'requestId')
  const import_mode = text(form, 'importMode')
  const parsed = await readQuizDocument(form.get('document'))
  if (parsed.errors.length) return { errors: parsed.errors }
  if (!isRecordId(request_id) || parsed.digest !== text(form, 'digest') || !['append','replace'].includes(import_mode)) {
    return { errors: ['Preview the current file before importing.'] }
  }
  const questions = parsed.questions.map(({ prompt, choices, correct_choices }) => ({ prompt, choices, correct_choices }))
  const { data, error } = await client.rpc('import_quiz_questions', { course, request_id, filename: parsed.name, import_mode, questions })
  if (error) return { errors: [error.code === '22023' || error.code === 'P0002' ? error.message : 'The questions could not be imported. Try again.'] }
  return { imported: data }
}
