'use server'

import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { isIsoDate } from '../../../lib/dates'
import { courseEditorUrl } from './editor-links'

const text = (form, field) => String(form.get(field) ?? '').trim()
const back = (course, batch, status) => redirect(courseEditorUrl(course, { view: 'batches', batch, status }))
const validLocal = value => isIsoDate(value.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
const validClock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)

// Creates or updates one batch. Every field is chosen by staff; nothing is filled in for them.
export async function saveBatch(course, batch, form) {
  if (!isRecordId(course) || (batch && !isRecordId(batch))) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  const target = batch || 'new'
  const invalid = () => back(course, target, 'batch-invalid')

  const name = text(form, 'name').replace(/\s+/g, ' ')
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) invalid()
  const [startsOn, endsOn] = [text(form, 'starts_on'), text(form, 'ends_on')]
  if (!isIsoDate(startsOn) || !isIsoDate(endsOn) || endsOn < startsOn) back(course, target, 'batch-dates')
  const [opens, closes] = [text(form, 'enrol_opens_at'), text(form, 'enrol_closes_at')]
  if (!validLocal(opens) || !validLocal(closes) || closes <= opens) back(course, target, 'batch-window')
  const lastDay = Date.parse(`${endsOn}T00:00:00+05:30`) + 86400000
  if (Date.parse(`${closes}:00+05:30`) > lastDay) back(course, target, 'batch-window')
  const days = [...new Set(form.getAll('class_days').map(Number))].sort((a, b) => a - b)
  if (!days.length || days.some(day => !Number.isInteger(day) || day < 1 || day > 7)) back(course, target, 'batch-days')
  const [starts, ends] = [text(form, 'class_starts'), text(form, 'class_ends')]
  if (!validClock(starts) || !validClock(ends) || ends <= starts) back(course, target, 'batch-times')

  const limitText = text(form, 'seat_limit')
  const seat_limit = limitText === '' ? null : Number(limitText)
  if (seat_limit !== null && (!Number.isInteger(seat_limit) || seat_limit < 1 || seat_limit > 10000)) invalid()
  const whenFull = text(form, 'when_full')
  if (seat_limit !== null && !['close', 'waitlist'].includes(whenFull)) back(course, target, 'batch-full-rule')
  const waitlist = seat_limit !== null && whenFull === 'waitlist'
  const offerText = text(form, 'offer_hours')
  const offer_hours = waitlist ? Number(offerText) : null
  if (waitlist && (!offerText || !Number.isInteger(offer_hours) || offer_hours < 1 || offer_hours > 168)) back(course, target, 'batch-full-rule')

  const record = {
    name, starts_on: startsOn, ends_on: endsOn,
    enrol_opens_at: `${opens}:00+05:30`, enrol_closes_at: `${closes}:00+05:30`,
    class_days: days, class_starts: starts, class_ends: ends, seat_limit, waitlist, offer_hours,
  }
  const query = batch
    ? client.from('course_batches').update(record).eq('course_id', course).eq('id', batch)
    : client.from('course_batches').insert({ course_id: course, ...record })
  const { data, error } = await query.select('id').single()
  if (error || !data) back(course, target, error?.code === '23514' ? 'batch-invalid' : 'batch-error')
  back(course, data.id, batch ? 'batch-saved' : 'batch-added')
}

// Archived batches stop taking enrolments and disappear from the course page; learners keep their place.
export async function archiveBatch(course, batch, archive) {
  if (!isRecordId(course) || !isRecordId(batch)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  const { error } = await client.from('course_batches').update({ archived_at: archive ? new Date().toISOString() : null })
    .eq('course_id', course).eq('id', batch).select('id').single()
  back(course, batch, error ? 'batch-error' : archive ? 'batch-archived' : 'batch-restored')
}

// Only a batch nobody has used can be deleted; anything else is archived instead.
export async function deleteBatch(course, batch, form) {
  if (!isRecordId(course) || !isRecordId(batch)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  if (form.get('confirm') !== 'on') back(course, batch, 'batch-invalid')
  const { error } = await client.from('course_batches').delete().eq('course_id', course).eq('id', batch).select('id').single()
  if (error) back(course, batch, error.code === '23503' ? 'batch-in-use' : 'batch-error')
  back(course, null, 'batch-deleted')
}

export async function moveLearner(course, learner, from, form) {
  if (!isRecordId(course) || !isRecordId(learner) || (from && !isRecordId(from))) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  const batch = text(form, 'batch')
  const reason = text(form, 'reason')
  if (!isRecordId(batch) || !reason || reason.length > 500) back(course, from, 'move-invalid')
  const { error } = await client.rpc('move_enrolment_batch', { course, learner, batch, reason })
  back(course, from, error ? 'move-error' : 'moved')
}
