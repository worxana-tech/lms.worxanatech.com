'use server'

import { redirect } from 'next/navigation'
import { handoutPath, isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'

function staffPage(course, status) {
  redirect(`/dashboard/courses${course ? `/${course}` : ''}?status=${status}`)
}

const read = (form, field) => String(form.get(field) ?? '').trim()

export async function saveCourse(course, form) {
  if (course && !isRecordId(course)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const title = read(form, 'title')
  const summary = read(form, 'summary')
  const status = read(form, 'status')
  const price = read(form, 'price')
  const price_paise = parseInr(price)
  const free_enrolment = form.get('free') === 'on'
  if (!title || title.length > 150 || summary.length > 2000 ||
      (free_enrolment && price) ||
      (price && (price_paise === null || price_paise < 100 || price_paise > 100000000)) ||
      !['draft', 'published', 'unpublished', 'archived'].includes(status)) staffPage(course, 'invalid')

  const values = { title, summary, status, price_paise, free_enrolment }
  const query = course
    ? client.from('courses').update(values).eq('id', course)
    : client.from('courses').insert(values)
  const { data, error } = await query.select('id').single()
  if (error || !data) staffPage(course, 'error')
  staffPage(data.id, 'saved')
}

function providerLink(value, hostname) {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname === hostname && !url.username && !url.password && !url.port) {
      return url.href
    }
  } catch {}
  throw new Error('Invalid provider link')
}

export async function saveLesson(course, lesson, form) {
  if (!isRecordId(course) || (lesson && !isRecordId(lesson))) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const title = read(form, 'title')
  const module_title = read(form, 'module')
  const body = read(form, 'body')
  const position = Number(read(form, 'position'))
  if (!title || title.length > 150 || module_title.length > 150 || body.length > 20000 ||
      !Number.isInteger(position) || position < 1 || position > 9999) staffPage(course, 'invalid')

  let links
  try {
    links = {
      drive_url: providerLink(read(form, 'drive'), 'drive.google.com'),
      meet_url: providerLink(read(form, 'meet'), 'meet.google.com'),
    }
  } catch {
    staffPage(course, 'invalid-link')
  }
  const record = { title, module_title, body, position, published: form.get('published') === 'on', ...links }
  const query = lesson
    ? client.from('lessons').update(record).eq('course_id', course).eq('id', lesson)
    : client.from('lessons').insert({ course_id: course, ...record })
  const { data, error } = await query.select('id').single()
  if (error || !data) staffPage(course, 'error')
  staffPage(course, 'saved')
}

export async function uploadHandout(course, lesson, form) {
  if (!isRecordId(course) || !isRecordId(lesson)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const file = form.get('handout')
  if (!(file instanceof File) || file.type !== 'application/pdf' || file.size > 4194304 ||
      await file.slice(0, 5).text() !== '%PDF-') staffPage(course, 'invalid-pdf')

  const { data: entry } = await client.from('lessons').select('id').eq('course_id', course).eq('id', lesson).single()
  if (!entry) staffPage(course, 'error')
  const { error } = await client.storage.from('course-handouts')
    .upload(handoutPath(course, lesson), file, { contentType: 'application/pdf', upsert: true })
  if (error) staffPage(course, 'error')
  const saved = await client.from('lessons').update({ has_handout: true }).eq('course_id', course).eq('id', lesson)
    .select('id').single()
  if (saved.error) staffPage(course, 'error')
  staffPage(course, 'saved')
}

export async function grantAccess(course, form) {
  if (!isRecordId(course)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const email = read(form, 'email')
  const reason = read(form, 'reason')
  if (!email || email.length > 254 || !reason || reason.length > 500) staffPage(course, 'invalid')
  const { error } = await client.rpc('grant_course_access', { course, learner_email: email, reason })
  if (error?.code === 'P0002') staffPage(course, 'learner-missing')
  if (error) staffPage(course, 'grant-error')
  staffPage(course, 'granted')
}

export async function recordAttendance(course, lesson, form) {
  if (!isRecordId(course) || !isRecordId(lesson)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const email = read(form, 'email')
  if (!email || email.length > 254) staffPage(course, 'invalid')
  const { error } = await client.rpc('mark_meet_attendance', { course, lesson, learner_email: email })
  staffPage(course, error ? 'attendance-error' : 'attendance-saved')
}
