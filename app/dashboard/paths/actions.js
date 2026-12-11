'use server'

import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { learningPathUrl } from './links'

export async function saveLearningPath(id, form) {
  const { client } = await requireCourseStaff(true)
  const edit = isRecordId(id) ? { path: id } : { view: 'create' }
  const title = String(form.get('title') ?? '').trim()
  const description = String(form.get('description') ?? '').trim()
  const positions = Array.from(form.entries()).flatMap(([key, value]) => {
    if (!key.startsWith('course-') || !value) return []
    return [{ course: key.slice(7), position: Number(value) }]
  })
  if ((id && !isRecordId(id)) || !title || title.length > 120 || description.length > 1200 || !positions.length || positions.length > 50
    || positions.some(row => !isRecordId(row.course) || !Number.isInteger(row.position) || row.position < 1 || row.position > 50)
    || new Set(positions.map(row => row.position)).size !== positions.length) redirect(learningPathUrl({ ...edit, status: 'invalid' }))
  const course_ids = positions.sort((left, right) => left.position - right.position).map(row => row.course)
  const values = { title, description, course_ids, published: form.get('published') === 'on' }
  const query = id ? client.from('learning_paths').update(values).eq('id', id) : client.from('learning_paths').insert(values)
  const { error } = await query.select('id').single()
  redirect(error ? learningPathUrl({ ...edit, status: 'error' }) : learningPathUrl({ status: 'saved' }))
}
