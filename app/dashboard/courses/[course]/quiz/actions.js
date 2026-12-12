'use server'

import { notFound, redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { readQuizDocument } from '../../../../../lib/word-quiz'

const text = (form, field) => String(form.get(field) ?? '').trim()

function editorPath(course, quiz, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString()
  return `/dashboard/courses/${course}/quiz${quiz ? '/' + quiz : ''}${query ? '?' + query : ''}`
}

class InvalidField extends Error {}

// Every rule is optional to save and starts blank: an empty field stays "not chosen yet".
const pick = (form, field, allowed) => {
  const value = text(form, field)
  if (!value) return null
  if (!allowed.includes(value)) throw new InvalidField(field)
  return value
}
const yesNo = (form, field) => {
  const value = pick(form, field, ['yes', 'no'])
  return value === null ? null : value === 'yes'
}
const whole = (form, field, min, max) => {
  const value = text(form, field)
  if (!value) return null
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) throw new InvalidField(field)
  return number
}
const decimal = (form, field, min, max, { exclusiveMin = false } = {}) => {
  const value = text(form, field)
  if (!value) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number > max || (exclusiveMin ? number <= min : number < min)) throw new InvalidField(field)
  return Math.round(number * 100) / 100
}
const moment = (form, field) => {
  const value = text(form, field)
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}:00+05:30`))) throw new InvalidField(field)
  return `${value}:00+05:30`
}

export async function createQuiz(course, form) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireCourseStaff(true)
  const title = text(form, 'title')
  if (!title || title.length > 150) redirect(editorPath(course, null, { status: 'invalid' }))
  const { data: last } = await client.from('course_quizzes').select('position').eq('course_id', course)
    .order('position', { ascending: false }).limit(1).maybeSingle()
  const { data, error } = await client.from('course_quizzes')
    .insert({ course_id: course, title, is_final: form.get('final') === 'on', position: Math.min((last?.position ?? 0) + 1, 999) })
    .select('id').single()
  if (error) redirect(editorPath(course, null, { status: error.code === '23505' ? 'final-exists' : 'error' }))
  redirect(editorPath(course, data.id, { status: 'created' }))
}

export async function saveQuizSettings(course, quiz, form) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
  const { client } = await requireCourseStaff(true)
  let record
  try {
    const title = text(form, 'title')
    const instructions = text(form, 'instructions')
    const module_title = text(form, 'module_title')
    const lesson = text(form, 'lesson_id')
    if (!title || title.length > 150) throw new InvalidField('title')
    if (instructions.length > 4000) throw new InvalidField('instructions')
    if (module_title.length > 150) throw new InvalidField('module_title')
    if (lesson && !isRecordId(lesson)) throw new InvalidField('lesson_id')
    const kind = pick(form, 'kind', ['graded', 'practice', 'survey'])
    const unit = { minutes: 1, hours: 60, days: 1440 }[text(form, 'cooldown_unit') || 'hours']
    if (!unit) throw new InvalidField('cooldown_unit')
    const wait = decimal(form, 'cooldown', 0, 525600)
    const cooldown = wait === null ? null : Math.round(wait * unit)
    if (cooldown !== null && cooldown > 525600) throw new InvalidField('cooldown')
    record = {
      title, instructions, module_title: module_title || null, lesson_id: lesson || null,
      kind,
      pass_mode: pick(form, 'pass_mode', ['percent', 'marks']),
      pass_percent: whole(form, 'pass_percent', 1, 100),
      pass_marks: decimal(form, 'pass_marks', 0, 100000, { exclusiveMin: true }),
      attempt_limit: whole(form, 'attempt_limit', 1, 20),
      cooldown_minutes: cooldown,
      retake_after_pass: yesNo(form, 'retake_after_pass'),
      score_policy: pick(form, 'score_policy', ['highest', 'latest', 'first']),
      result_timing: pick(form, 'result_timing', ['instant', 'submit', 'release', 'close']),
      results_release_at: moment(form, 'results_release_at'),
      show_score: yesNo(form, 'show_score'),
      show_pass_fail: yesNo(form, 'show_pass_fail'),
      show_question_results: yesNo(form, 'show_question_results'),
      show_correct_answers: yesNo(form, 'show_correct_answers'),
      show_explanations: yesNo(form, 'show_explanations'),
      answer_reveal: pick(form, 'answer_reveal', ['immediately', 'after_pass', 'after_attempts']),
      instant_retry: yesNo(form, 'instant_retry'),
      navigation: pick(form, 'navigation', ['free', 'forward']),
      shuffle_questions: yesNo(form, 'shuffle_questions'),
      shuffle_choices: yesNo(form, 'shuffle_choices'),
      question_selection: pick(form, 'question_selection', ['all', 'random']),
      draw_count: whole(form, 'draw_count', 1, 100),
      tab_warning: yesNo(form, 'tab_warning'),
      timed: yesNo(form, 'timed'),
      time_limit_minutes: whole(form, 'time_limit_minutes', 1, 240),
      negative_marking: yesNo(form, 'negative_marking'),
      negative_ratio: decimal(form, 'negative_ratio', 0, 1, { exclusiveMin: true }),
      partial_marks: yesNo(form, 'partial_marks'),
      availability: pick(form, 'availability', ['always', 'window']),
      opens_at: moment(form, 'opens_at'),
      closes_at: moment(form, 'closes_at'),
      prerequisite: pick(form, 'prerequisite', ['none', 'lessons', 'module']),
      prerequisite_percent: whole(form, 'prerequisite_percent', 1, 100),
      prerequisite_module: text(form, 'prerequisite_module').slice(0, 150) || null,
      show_rules: yesNo(form, 'show_rules'),
    }
    if (record.opens_at && record.closes_at && Date.parse(record.opens_at) >= Date.parse(record.closes_at)) throw new InvalidField('closes_at')
  } catch (error) {
    if (!(error instanceof InvalidField)) throw error
    redirect(editorPath(course, quiz, { status: 'invalid', field: error.message }))
  }
  // Rules that do not apply to the chosen options are cleared so they cannot surprise anyone later.
  if (record.kind !== 'graded') Object.assign(record, { pass_mode: null, pass_percent: null, pass_marks: null,
    retake_after_pass: null, show_pass_fail: null, negative_marking: null, negative_ratio: null })
  if (record.kind === 'survey') Object.assign(record, { score_policy: null, show_score: null, show_question_results: null,
    show_correct_answers: null, show_explanations: null, answer_reveal: null, partial_marks: null })
  if (record.result_timing !== 'instant') record.instant_retry = null
  if (record.result_timing !== 'release') record.results_release_at = null
  if (record.show_correct_answers !== true && record.show_explanations !== true) record.answer_reveal = null
  if (record.availability !== 'window') Object.assign(record, { opens_at: null, closes_at: null })
  const { error } = await client.from('course_quizzes').update(record).eq('course_id', course).eq('id', quiz).select('id').single()
  redirect(editorPath(course, quiz, { status: error ? (error.code === '22023' ? 'blocked' : 'error') : 'saved' }))
}

export async function setQuizPublished(course, quiz, published) {
  if (!isRecordId(course) || !isRecordId(quiz)) notFound()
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
