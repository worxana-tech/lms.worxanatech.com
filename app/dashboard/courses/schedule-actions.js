'use server'

import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { courseEditorUrl } from './editor-links'

const text = (form, field) => String(form.get(field) ?? '').trim()
const back = (course, status) => redirect(courseEditorUrl(course, { view: 'schedule', status }))
const choice = (form, field, allowed) => allowed.includes(text(form, field)) ? text(form, field) : null

// A whole number in range, or null when left empty (not chosen yet).
function whole(form, field, min, max, course) {
  const value = text(form, field)
  if (value === '') return null
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) back(course, 'invalid')
  return number
}

export async function saveScheduleSettings(course, form) {
  if (!isRecordId(course)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)

  const language = text(form, 'language').replace(/\s+/g, ' ')
  // eslint-disable-next-line no-control-regex
  if (language.length > 40 || /[\u0000-\u001f\u007f]/.test(language)) back(course, 'invalid')

  const hours = whole(form, 'total_hours', 0, 166, course)
  const minutes = whole(form, 'total_minutes', 0, 59, course)
  let duration_minutes = null
  if (hours !== null || minutes !== null) {
    duration_minutes = (hours ?? 0) * 60 + (minutes ?? 0)
    if (duration_minutes < 1 || duration_minutes > 10000) back(course, 'invalid')
  }

  const effort = text(form, 'weekly_effort_hours')
  let weekly_effort_hours = null
  if (effort !== '') {
    weekly_effort_hours = Number(effort)
    if (!Number.isFinite(weekly_effort_hours) || weekly_effort_hours < 0.5 || weekly_effort_hours > 80
      || Math.round(weekly_effort_hours * 2) !== weekly_effort_hours * 2) back(course, 'invalid')
  }

  const recording_access = choice(form, 'recording_access', ['access', 'days'])
  const recording_days = recording_access === 'days' ? whole(form, 'recording_days', 1, 3650, course) : null
  if (recording_access === 'days' && recording_days === null) back(course, 'invalid')

  const enrolment_kind = choice(form, 'enrolment_kind', ['open', 'batches'])
  const access_mode = choice(form, 'access_mode', ['days', 'date', 'batch_end'])
  const values = {
    language: language || null,
    duration_minutes,
    weekly_effort_hours,
    lesson_order: choice(form, 'lesson_order', ['free', 'sequential']),
    lesson_release: choice(form, 'lesson_release', ['all', 'date', 'days']),
    join_window_minutes: whole(form, 'join_window_minutes', 0, 1440, course),
    recording_access,
    recording_days,
    enrolment_kind,
    access_mode,
    default_access_days: null,
    access_until: null,
    access_after_end_days: null,
    after_expiry: choice(form, 'after_expiry', ['results', 'read']),
  }
  if (access_mode === 'days') {
    values.default_access_days = whole(form, 'access_days', 1, 3650, course)
    if (values.default_access_days === null) back(course, 'invalid')
  } else if (access_mode === 'batch_end') {
    values.access_after_end_days = whole(form, 'access_after_end_days', 0, 3650, course)
    if (values.access_after_end_days === null || enrolment_kind !== 'batches') back(course, 'batch-access')
  } else if (access_mode === 'date') {
    const date = text(form, 'access_until')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) back(course, 'invalid')
    // Access lasts to the end of the chosen day in India.
    values.access_until = `${date}T23:59:59+05:30`
    if (Date.parse(values.access_until) <= Date.now()) back(course, 'past-date')
  }

  const { error } = await client.from('courses').update(values).eq('id', course).select('id').single()
  if (error?.message?.includes('open orders')) back(course, 'open-orders')
  if (error?.message?.includes('At least one batch')) back(course, 'need-batch')
  if (error) back(course, error.code === '22023' ? 'blocked' : error.code === '23514' ? 'invalid' : 'error')
  back(course, 'saved')
}
