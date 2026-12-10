'use server'

import { randomUUID } from 'node:crypto'
import { notFound } from 'next/navigation'
import { demoModeEnabled } from '../../../lib/demo-courses'
import { readQuizDocument } from '../../../lib/word-quiz'

export async function previewDemoQuiz(course, form) {
  if (!demoModeEnabled()) notFound()
  const result = await readQuizDocument(form.get('document'))
  return { ...result, requestId: randomUUID() }
}

export async function importDemoQuiz(course, form) {
  if (!demoModeEnabled()) notFound()
  const result = await readQuizDocument(form.get('document'))
  if (result.errors.length) return { errors: result.errors }
  if (result.digest !== form.get('digest') || !form.get('requestId')) {
    return { errors: ['Preview the current file before importing.'] }
  }
  return { imported: result.questions.length, questions: result.questions }
}
