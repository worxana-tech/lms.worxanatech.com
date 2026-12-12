'use server'

import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'

export async function markAnswer(attempt, question, form) {
  if (!isRecordId(attempt) || !isRecordId(question)) notFound()
  const { client } = await requireCourseStaff(true)
  const earned = Number(String(form.get('earned') ?? '').trim())
  const feedback = String(form.get('feedback') ?? '').trim()
  if (!Number.isFinite(earned) || earned < 0 || feedback.length > 2000) redirect('/dashboard/marking?status=invalid')
  const { error } = await client.rpc('grade_quiz_text_answer', { attempt, question, earned, feedback: feedback || null })
  redirect(`/dashboard/marking?status=${error ? (error.code === '22023' ? 'invalid' : 'error') : 'marked'}`)
}
