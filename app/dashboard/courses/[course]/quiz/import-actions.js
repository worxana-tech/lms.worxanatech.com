'use server'

import { randomUUID } from 'node:crypto'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { readQuizDocument } from '../../../../../lib/word-quiz'
import { parseQuizText, splitQuizBlocks } from '../../../../../lib/quiz-text'
import { normalizeQuizPicture, picturePreview } from '../../../../../lib/quiz-picture'
import { isQuizScope, scopeQuiz } from '../../../../../lib/quiz-scope'

const docType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const invalid = { error: 'Open a draft quiz and try again.' }
const path = request => request + '.docx'
const imagePath = (course, quiz, user, request, n, ext) => [course, quiz, user.id, request, n + '.' + ext].join('/')

async function draft(course, quiz) {
  if (!isQuizScope(course) || !isRecordId(quiz)) return
  const session = await requireCourseStaff(true)
  const { data } = await scopeQuiz(session.client.from('course_quizzes').select('id'), course)
    .eq('id', quiz)
    .eq('published', false)
    .maybeSingle()
  return data && session
}

export async function beginQuizImport(course, quiz, kind, numbers = []) {
  const session = await draft(course, quiz)
  if (
    !session ||
    !['docx', 'pdf'].includes(kind) ||
    !Array.isArray(numbers) ||
    numbers.length > 100 ||
    numbers.some(n => !Number.isInteger(n) || n < 1 || n > 100)
  )
    return invalid
  const { client, user } = session
  const request = randomUUID()
  const uploads = {}
  const word = kind === 'docx'
  const bucket = client.storage.from(word ? 'quiz-imports' : 'quiz-media')
  const list = word ? [0] : numbers
  for (let i = 0; i < list.length; i += 5) {
    await Promise.all(
      list.slice(i, i + 5).map(async n => {
        const key = word ? path(request) : imagePath(course, quiz, user, request, n, 'png')
        const { data } = await bucket.createSignedUploadUrl(key)
        if (data) uploads[n] = { url: data.signedUrl, type: word ? docType : 'image/png' }
      })
    )
  }
  return Object.keys(uploads).length === list.length ? { request, uploads } : { error: 'Could not prepare the upload.' }
}

async function readSource(client, request) {
  const { data } = await client.storage.from('quiz-imports').download(path(request))
  if (!data) return { error: 'Choose the Word file again. The previous upload is unavailable.' }
  const parsed = await readQuizDocument(new File([data], 'quiz.docx'), { includePictures: true })
  if (!parsed.text || splitQuizBlocks(parsed.text).length > 100 || parsed.text.length > 400000)
    return { error: parsed.errors?.[0] || 'Choose a smaller Word file.' }
  return parsed
}

export async function previewQuizWord(course, quiz, request) {
  const session = await draft(course, quiz)
  if (!session || !isRecordId(request)) return invalid
  const { client } = session
  const source = await readSource(client, request)
  if (source.error) return source
  const { text, warnings } = source
  const pictures = {}
  for (const [n, bytes] of Object.entries(source.pictures)) {
    try {
      pictures[n] = await picturePreview(await normalizeQuizPicture(bytes))
    } catch {
      warnings.push('Question ' + n + ': this picture could not be read. Try a smaller PNG or JPEG.')
    }
  }
  return { text, warnings, pictures }
}

export async function discardQuizSource(quiz, request) {
  if (!isRecordId(quiz) || !isRecordId(request)) return
  const { client } = await requireCourseStaff(true)
  await client.storage.from('quiz-imports').remove([path(request)])
}

export async function appendQuizImport(course, quiz, request, name, rows) {
  const session = await draft(course, quiz)
  if (
    !session ||
    !isRecordId(request) ||
    typeof name !== 'string' ||
    name.length > 200 ||
    !/\.(pdf|docx)$/i.test(name) ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 100
  )
    return invalid
  const { client, user } = session
  const pdf = /\.pdf$/i.test(name)
  const source = pdf ? null : await readSource(client, request)
  if (source?.error) return source
  const seen = new Set()
  const questions = []
  for (const row of rows) {
    const { number, block, marks } = row
    if (
      !Number.isInteger(number) ||
      number < 1 ||
      number > 100 ||
      seen.has(number) ||
      typeof block !== 'string' ||
      block.length > 4000 ||
      !Number.isFinite(marks) ||
      marks < 0.01 ||
      marks > 1000 ||
      Math.abs(Math.round(marks * 100) - marks * 100) > 1e-6
    )
      return { error: 'Check the text and points on each question.' }
    seen.add(number)
    const parsed = parseQuizText(block)
    if (parsed.errors.length || parsed.questions.length !== 1) return { error: 'Check question ' + number + '.' }
    const { prompt, choices, correct_choices } = parsed.questions[0]
    questions.push({ prompt, choices, correct_choices, marks })
  }
  const bucket = client.storage.from('quiz-media')
  for (const [i, { number, picture }] of rows.entries()) {
    if (!picture) continue
    const key = imagePath(course, quiz, user, request, number, pdf ? 'png' : 'webp')
    try {
      if (pdf) {
        const { data } = await bucket.download(key)
        if (!data || data.size > 2097152 || data.type !== 'image/png') throw Error()
        await normalizeQuizPicture(Buffer.from(await data.arrayBuffer()), { pdf: true })
      } else {
        const bytes = await normalizeQuizPicture(source.pictures[number])
        const { error } = await bucket.upload(key, bytes, { contentType: 'image/webp', upsert: true })
        if (error) throw Error()
      }
      questions[i].image_path = key
    } catch {
      return {
        error: 'Question ' + number + ' has a picture that could not be verified. Check the file and try again.',
      }
    }
  }
  const { data, error } = await client.rpc('append_quiz_import', {
    quiz,
    request_id: request,
    filename: name,
    questions,
  })
  if (error)
    return { error: error.code === '22023' ? error.message : 'Import failed. Check the questions and try again.' }
  if (!pdf) await client.storage.from('quiz-imports').remove([path(request)])
  return { imported: data }
}
