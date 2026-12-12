'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../lib/course-access'
import { batchStatus } from '../../../lib/checkout-messages'

export async function joinCourse(course, form) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const batch = String(form?.get('batch') ?? '')
  if (batch && !isRecordId(batch)) redirect(`/courses/${course}?order=batch-required#batch-title`)
  const { error } = await client.rpc('join_free_course', { course, batch: batch || null })
  const status = error && (batchStatus(error.message) ?? 'unavailable')
  redirect(`/courses/${course}${status ? `?order=${status}${status.startsWith('batch') ? '#batch-title' : ''}` : ''}`)
}

export async function joinWaitlist(course, batch) {
  if (!isRecordId(course) || !isRecordId(batch)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('join_batch_waitlist', { batch })
  const status = !error ? 'waitlist-joined' : error.message === 'Seats are still available in this batch' ? 'waitlist-seats'
    : batchStatus(error.message) ?? 'waitlist-error'
  redirect(`/courses/${course}?order=${status}#batch-title`)
}

export async function leaveWaitlist(course, batch) {
  if (!isRecordId(course) || !isRecordId(batch)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('leave_batch_waitlist', { batch })
  redirect(`/courses/${course}?order=${error ? 'waitlist-error' : 'waitlist-left'}#batch-title`)
}

export async function openLesson(course, lesson, complete) {
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client } = await requireLearnerSession(true)
  const path = `/courses/${course}/lessons/${lesson}`
  const { error } = await client.rpc('record_lesson_progress', { course, lesson, complete })
  if (error?.code === '42501') {
    // Read-only lessons after access ends open without recording progress.
    const readable = complete ? null : await client.rpc('has_lesson_read_access', { course, lesson })
    if (readable?.data === true) redirect(path)
    notFound()
  }
  redirect(error ? `${path}?progress=${error.code === '22023' ? 'early' : 'error'}` : path)
}
