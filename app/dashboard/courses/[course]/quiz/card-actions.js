'use server'

import { randomUUID } from 'node:crypto'
import { requireCourseStaff, isRecordId } from '../../../../../lib/course-access'
import { cardErrors } from '../../../../../lib/quiz-card'
import { normalizeQuizPicture } from '../../../../../lib/quiz-picture'
import { isQuizScope, scopeCourse, scopeQuiz } from '../../../../../lib/quiz-scope'

const failure = { error: 'The question could not be confirmed. Check the draft and try again.' }

export async function saveCard(course, quiz, card, form) {
  if (
    !isQuizScope(course) ||
    ![quiz, card?.id].every(isRecordId) ||
    !Number.isInteger(card.position) ||
    card.position < 1 ||
    card.position > 100
  )
    return failure
  const { client } = await requireCourseStaff(true)
  const [record, prior] = await Promise.all([
    scopeQuiz(client.from('course_quizzes').select('kind,published,course_id'), course).eq('id', quiz).single(),
    client.from('quiz_questions').select('id').eq('quiz_id', quiz).eq('id', card.id).maybeSingle(),
  ])
  if (!record.data || record.data.published || prior.error) return failure
  const errors = cardErrors(card, record.data.kind === 'survey')
  if (record.data.course_id === null && card.kind === 'short_text')
    errors.kind = 'Practice sets check answers automatically. Choose another question type.'
  if (Object.keys(errors).length) return { errors }
  const { kind, position } = card
  const bucket = client.storage.from('quiz-media')
  const prefix = course + '/' + quiz + '/'
  let image_path = card.image_path || null
  if (image_path && (typeof image_path !== 'string' || !image_path.startsWith(prefix) || image_path.includes('..')))
    return failure
  const upload = form.get('picture')
  if (upload?.size) {
    try {
      if (upload.size > 2097152) throw Error()
      const bytes = await normalizeQuizPicture(Buffer.from(await upload.arrayBuffer()))
      image_path = prefix + randomUUID() + '.webp'
      const { error } = await bucket.upload(image_path, bytes, { contentType: 'image/webp' })
      if (error) throw Error()
    } catch {
      return { errors: { picture: 'Choose a PNG, JPEG, WebP or GIF picture up to 2 MB.' } }
    }
  }
  const options = ['single', 'multiple', 'true_false'].includes(kind)
  const row = {
    kind,
    position,
    image_path,
    prompt: card.prompt.trim(),
    marks: Number(card.marks),
    active: card.active === true,
    choices: options ? card.choices.map(c => c.trim()) : [],
    correct_choices: options ? card.correct_choices : [],
    number_answer: kind === 'number' ? Number(card.number_answer) : null,
    number_tolerance: kind === 'number' ? Number(card.number_tolerance) : 0,
    explanation: card.explanation.trim(),
    model_answer: kind === 'short_text' ? card.model_answer.trim() : '',
  }
  const bank = client.from('quiz_questions')
  const write = prior.data
    ? bank.update(row).eq('quiz_id', quiz).eq('id', card.id)
    : bank.insert({ ...row, id: card.id, course_id: scopeCourse(course), quiz_id: quiz })
  const { data, error } = await write.select('*').single()
  if (error || !data) return failure
  const picture = image_path ? (await bucket.createSignedUrl(image_path, 3600)).data?.signedUrl : null
  return { card: { ...data, picture } }
}

export async function moveCards(quiz, ids) {
  if (!isRecordId(quiz) || !Array.isArray(ids) || ids.length > 100 || !ids.every(isRecordId)) return failure
  const { client } = await requireCourseStaff(true)
  const { error } = await client.rpc('order_quiz_questions', { quiz, ids })
  return error ? failure : { ok: true }
}

export async function removeCard(quiz, question) {
  if (![quiz, question].every(isRecordId)) return failure
  const { client } = await requireCourseStaff(true)
  const { data, error } = await client.rpc('remove_quiz_question', { quiz, question })
  return error ? failure : { hidden: data }
}
