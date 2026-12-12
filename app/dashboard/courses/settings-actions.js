'use server'

import { randomUUID } from 'node:crypto'
import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { courseEditorUrl } from './editor-links'
import { noticeRules, preview, selection } from './settings-groups'

export async function saveNotifications(course, form) {
  if (!isRecordId(course)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  const back = status => redirect(courseEditorUrl(course, { view: 'notifications', status }))
  const values = {}
  for (const [name, , extra, , min, max] of noticeRules) {
    const answer = form.get(name)
    if (answer !== null && !['yes', 'no'].includes(answer)) back('invalid')
    values[name] = answer === null ? null : answer === 'yes'
    if (!extra) continue
    const count = Number(form.get(extra))
    if (values[name] && (!Number.isInteger(count) || count < min || count > max)) back('invalid')
    values[extra] = values[name] ? count : null
  }
  const { error } = await client.from('courses').update(values).eq('id', course).select('id').single()
  back(!error ? 'saved' : error.code === '22023' ? 'blocked' : 'error')
}

export async function copySettings(course, source, chosen, digest, form) {
  if (!isRecordId(course)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)
  const back = status => redirect(courseEditorUrl(course, { view: 'settings', status }))
  const groups = selection(chosen)
  if (form.get('confirm') !== 'yes' || !groups.length || !isRecordId(source) || source === course) back('copy-invalid')
  const { data } = await client.from('courses').select('*').in('id', [source, course])
  const from = data?.find(row => row.id === source && row.status !== 'archived')
  const to = data?.find(row => row.id === course)
  if (!from || !to) back('copy-invalid')
  const check = preview(from, to, groups)
  if (check.digest !== digest || !check.changes.length) back('copy-changed')

  const bucket = client.storage.from('certificate-media')
  let signature_path = null
  if (groups.includes('certificate') && from.certificate_signature_path) {
    const original = from.certificate_signature_path
    if (!original.startsWith(source + '/') || !/\.(jpg|png)$/.test(original)) back('copy-image')
    signature_path = course + '/' + randomUUID() + original.slice(-4)
    const { error } = await bucket.copy(original, signature_path)
    if (error) back('copy-image')
  }
  const { error } = await client.rpc('confirm_course_settings', {
    target: course, source, groups, signature_path, ...check.expected,
  })
  if (error && signature_path) {
    const cleanup = await bucket.remove([signature_path])
    if (cleanup.error) back('copy-cleanup')
  }
  if (error?.code === '40001') back('copy-changed')
  if (error?.message?.includes('open orders')) back('copy-orders')
  if (error?.message?.includes('gaps')) back('copy-blocked')
  if (error) back('copy-invalid')

  // Only a successful certificate copy can retire this target's previous signature.
  // Storage rechecks all references under RLS at deletion, even if they changed after this call.
  const previous = to.certificate_signature_path
  if (groups.includes('certificate') && previous?.startsWith(course + '/') && previous !== signature_path) {
    const unused = await client.rpc('unused_course_signature', { path: previous })
    if (unused.error) back('copied-cleanup')
    if (unused.data === true) {
      const removed = await bucket.remove([previous])
      if (removed.error || !removed.data?.length) back('copied-cleanup')
    }
  }
  back('copied')
}
