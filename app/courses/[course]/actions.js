'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../lib/course-access'

export async function openLesson(course, lesson, complete) {
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client } = await requireLearnerSession(true)
  const path = `/courses/${course}/lessons/${lesson}`
  const { error } = await client.rpc('record_lesson_progress', { course, lesson, complete })
  if (error?.code === '42501') notFound()
  redirect(error ? `${path}?progress=error` : path)
}
