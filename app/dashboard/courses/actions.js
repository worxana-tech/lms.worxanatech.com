'use server'

import { redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { handoutPath, isRecordId, requireCourseStaff, requireSuperAdmin } from '../../../lib/course-access'
import { parseInr } from '../../../lib/money'
import { isIsoDate } from '../../../lib/dates'
import { courseEditorUrl } from './editor-links'

function staffPage(course, status, options) {
  redirect(course ? courseEditorUrl(course, { ...options, status }) : '/dashboard/courses?view=create&status=' + status)
}

const read = (form, field) => String(form.get(field) ?? '').trim()

export async function saveCourse(course, form) {
  if (course && !isRecordId(course)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const title = read(form, 'title')
  const summary = read(form, 'summary')
  const status = read(form, 'status')
  const description = read(form, 'description')
  const category = read(form, 'category')
  const level = read(form, 'level')
  const prerequisites = read(form, 'prerequisites')
  const outcomes = read(form, 'outcomes')
  const instructor = read(form, 'instructor')
  const thumbnail_url = read(form, 'thumbnail') || null
  if (!title || title.length > 150 || summary.length > 2000 ||
      description.length > 12000 || category.length > 100 || !['', 'beginner', 'intermediate', 'advanced'].includes(level) ||
      prerequisites.length > 4000 || outcomes.length > 4000 || instructor.length > 150 ||
      !['draft', 'published', 'unpublished', 'archived'].includes(status)) staffPage(course, 'invalid', { view: 'settings' })

  if (thumbnail_url) {
    try {
      const url = new URL(thumbnail_url)
      if (url.protocol !== 'https:' || url.username || url.password || thumbnail_url.length > 1000) throw new Error('Invalid thumbnail')
    } catch { staffPage(course, 'invalid', { view: 'settings' }) }
  }
  // Total hours are set on the Schedule tab.
  const values = { title, summary, status, description, category, level,
    prerequisites, outcomes, instructor, thumbnail_url }
  const query = course
    ? client.from('courses').update(values).eq('id', course)
    : client.from('courses').insert(values)
  const { data, error } = await query.select('id').single()
  if (error?.code === '22023' && course) staffPage(course, 'blocked', { view: 'settings' })
  if (error?.code === '22023') {
    // A new course cannot start out published: save it as a draft and show what is left to choose.
    const draft = await client.from('courses').insert({ ...values, status: 'draft' }).select('id').single()
    if (draft.error || !draft.data) staffPage(null, 'error')
    staffPage(draft.data.id, 'blocked', { view: 'settings' })
  }
  if (error || !data) staffPage(course, 'error', { view: 'settings' })
  staffPage(data.id, 'saved', course ? { view: 'settings' } : undefined)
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
  const target = { lesson: lesson || 'new' }
  const title = read(form, 'title')
  const module_title = read(form, 'module')
  const body = read(form, 'body')
  const position = Number(read(form, 'position'))
  if (!title || title.length > 150 || module_title.length > 150 || body.length > 20000 ||
      !Number.isInteger(position) || position < 1 || position > 9999) staffPage(course, 'invalid', target)

  let links
  try {
    links = {
      drive_url: providerLink(read(form, 'drive'), 'drive.google.com'),
      meet_url: providerLink(read(form, 'meet'), 'meet.google.com'),
    }
  } catch {
    staffPage(course, 'invalid-link', target)
  }
  const session = read(form, 'session')
  const sessionEnd = read(form, 'sessionEnd')
  const validTime = value => isIsoDate(value.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  if ((session && (!links.meet_url || !validTime(session))) ||
      (sessionEnd && (!session || !validTime(sessionEnd) || sessionEnd <= session))) {
    staffPage(course, 'invalid', target)
  }
  if (session && !sessionEnd) staffPage(course, 'session-end', target)
  const record = { title, module_title, body, position, published: form.get('published') === 'on', is_special: form.get('special') === 'on', ...links,
    session_starts_at: session ? `${session}:00+05:30` : null,
    session_ends_at: sessionEnd ? `${sessionEnd}:00+05:30` : null }
  // The batch picker is only on the form for courses that run in batches.
  if (read(form, 'batchMode') === 'on') {
    const batch = read(form, 'batch')
    if (batch && !isRecordId(batch)) staffPage(course, 'invalid', target)
    if (batch && record.is_special) staffPage(course, 'batch-special', target)
    record.batch_id = batch || null
  }
  // Only the release field for the course's chosen release mode is on the form.
  const releaseMode = read(form, 'releaseMode')
  if (releaseMode === 'date') {
    const releaseAt = read(form, 'releaseAt')
    if (releaseAt && !validTime(releaseAt)) staffPage(course, 'invalid', target)
    record.release_at = releaseAt ? `${releaseAt}:00+05:30` : null
  } else if (releaseMode === 'days') {
    const releaseDays = read(form, 'releaseDays')
    const days = Number(releaseDays)
    if (releaseDays && (!Number.isInteger(days) || days < 0 || days > 3650)) staffPage(course, 'invalid', target)
    record.release_after_days = releaseDays && days > 0 ? days : null
  }
  const query = lesson
    ? client.from('lessons').update(record).eq('course_id', course).eq('id', lesson)
    : client.from('lessons').insert({ course_id: course, ...record })
  const { data, error } = await query.select('id').single()
  if (error?.message === 'Create a new special lesson instead') staffPage(course, 'special-used', target)
  if (error || !data) staffPage(course, error?.message === 'Archive a special lesson that already has an order' ? 'special-sold' : 'error', target)
  if (links.drive_url && form.get('driveRestricted') === 'on') {
    const confirmation = await client.rpc('confirm_restricted_drive', { course, lesson: data.id, recording: links.drive_url })
    if (confirmation.error) staffPage(course, 'drive-confirmation-error', { lesson: data.id })
  }
  staffPage(course, 'saved', { lesson: data.id })
}

export async function changeLesson(course, lesson, action, form) {
  if (!isRecordId(course) || !isRecordId(lesson) || !['archive', 'restore', 'delete'].includes(action)) staffPage(null, 'invalid')
  if (action === 'delete' && form.get('confirm') !== 'on') staffPage(course, 'invalid', { lesson })
  const { client } = await requireCourseStaff(true)
  const { error } = await client.rpc('change_lesson_lifecycle', { course, lesson, action })
  staffPage(course, error ? 'lesson-lifecycle-error' : 'saved', { lesson: error || action !== 'delete' ? lesson : undefined })
}

export async function saveCourseTax(course, form) {
  if (!isRecordId(course)) staffPage(null, 'invalid')
  const { client, role } = await requireCourseStaff(true)
  if (role !== 'super_admin') staffPage(course, 'invalid', { view: 'access' })
  const rate = read(form, 'taxRate')
  const basis_points = parseInr(rate)
  if (basis_points === null || basis_points > 10000) staffPage(course, 'invalid', { view: 'access' })
  const { error } = await client.rpc('set_course_tax', { course, basis_points })
  staffPage(course, error ? 'error' : 'saved', { view: 'access' })
}

export async function saveCourseCommerce(course, form) {
  if (!isRecordId(course)) staffPage(null, 'invalid')
  const { client } = await requireSuperAdmin(true)
  const input = read(form, 'price')
  const price = input ? parseInr(input) : null
  const allow_free = form.get('free') === 'on'
  // The access period is set on the Schedule tab; null leaves it unchanged.
  const access_days = null
  const returning_kind = read(form, 'returningKind') || null
  const returning_value = returning_kind ? parseInr(read(form, 'returningValue')) : null
  const reason = read(form, 'reason')
  if ((input && (price === null || price < 100 || price > 100000000)) || (allow_free && price !== null) ||
    ![null, 'fixed', 'percent'].includes(returning_kind) || (returning_kind && (price === null || returning_value === null ||
      (returning_kind === 'fixed' && returning_value > price) ||
      (returning_kind === 'percent' && (returning_value < 1 || returning_value > 10000)))) ||
    !reason || reason.length > 500) staffPage(course, 'invalid', { view: 'access' })
  const { error } = await client.rpc('set_course_commerce', { course, price, allow_free, access_days, returning_kind, returning_value, reason })
  staffPage(course, error ? 'error' : 'saved', { view: 'access' })
}

export async function saveLessonCommerce(course, lesson, form) {
  if (![course, lesson].every(isRecordId)) staffPage(null, 'invalid')
  const { client } = await requireSuperAdmin(true)
  const price = parseInr(read(form, 'price'))
  const access_days = Number(read(form, 'accessDays'))
  const reason = read(form, 'reason')
  if (!price || price < 100 || price > 100000000 || !Number.isInteger(access_days) || access_days < 1 || access_days > 3650 ||
    !reason || reason.length > 500) staffPage(course, 'invalid', { lesson })
  const { error } = await client.rpc('set_special_lesson_commerce', { course, lesson, price, access_days, reason })
  staffPage(course, error ? 'error' : 'saved', { lesson })
}

export async function saveAttendance(course, lesson, learner, form) {
  if (![course, lesson, learner].every(isRecordId)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const state = read(form, 'attendance')
  const reason = read(form, 'reason')
  const path = `/dashboard/courses/${course}/attendance/${lesson}`
  if (!['present', 'absent'].includes(state) || reason.length > 500) redirect(`${path}?status=invalid`)
  const { error } = await client.rpc('set_meet_attendance', { course, lesson, learner, attended: state === 'present', reason: reason || null })
  redirect(`${path}?status=${error ? 'invalid' : 'saved'}`)
}

export async function uploadHandout(course, lesson, form) {
  if (!isRecordId(course) || !isRecordId(lesson)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const file = form.get('handout')
  if (!(file instanceof File) || file.type !== 'application/pdf' || file.size > 4194304 ||
      await file.slice(0, 5).text() !== '%PDF-') staffPage(course, 'invalid-pdf', { lesson })

  const { data: entry } = await client.from('lessons').select('id,handout_version').eq('course_id', course).eq('id', lesson).single()
  if (!entry) staffPage(course, 'error', { lesson })
  const version = randomUUID()
  const { error } = await client.storage.from('course-handouts')
    .upload(handoutPath(course, lesson, version), file, { contentType: 'application/pdf', cacheControl: '0, private, no-store' })
  if (error) staffPage(course, 'error', { lesson })
  const change = client.from('lessons').update({ has_handout: true, handout_version: version }).eq('course_id', course).eq('id', lesson)
  const saved = await (entry.handout_version ? change.eq('handout_version', entry.handout_version) : change.is('handout_version', null))
    .select('id').single()
  if (saved.error) staffPage(course, 'error', { lesson })
  staffPage(course, 'saved', { lesson })
}

export async function grantAccess(course, form) {
  if (!isRecordId(course)) staffPage(null, 'invalid')
  const { client } = await requireSuperAdmin(true)
  const email = read(form, 'email')
  const reason = read(form, 'reason')
  if (!email || email.length > 254 || !reason || reason.length > 500) staffPage(course, 'invalid', { view: 'access' })
  const batch = read(form, 'batch')
  if (batch && !isRecordId(batch)) staffPage(course, 'invalid', { view: 'access' })
  const { error } = await client.rpc('grant_course_access', { course, learner_email: email, reason, batch: batch || null })
  if (error?.message === 'Choose a batch' || error?.message?.startsWith('Choose a batch that')) staffPage(course, 'batch-required', { view: 'access' })
  if (error?.code === 'P0002') staffPage(course, 'learner-missing', { view: 'access' })
  if (error) staffPage(course, 'grant-error', { view: 'access' })
  staffPage(course, 'granted', { view: 'access' })
}

export async function recordAttendance(course, lesson, form) {
  if (!isRecordId(course) || !isRecordId(lesson)) staffPage(null, 'invalid')
  const { client } = await requireCourseStaff(true)
  const path = courseEditorUrl(course) + '/attendance/' + lesson
  const email = read(form, 'email')
  if (!email || email.length > 254) redirect(path + '?status=attendance-error')
  const { error } = await client.rpc('mark_meet_attendance', { course, lesson, learner_email: email })
  redirect(path + '?status=' + (error ? 'attendance-error' : 'attendance-saved'))
}
