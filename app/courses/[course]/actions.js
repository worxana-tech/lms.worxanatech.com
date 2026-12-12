'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../lib/course-access'

export async function joinCourse(course) {
  if (!isRecordId(course)) notFound()
  const { client } = await requireLearnerSession(true)
  const { error } = await client.rpc('join_free_course', { course })
  redirect(`/courses/${course}${error ? '?order=unavailable' : ''}`)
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
