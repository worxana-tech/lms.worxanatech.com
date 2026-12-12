'use server'

import { randomUUID } from 'node:crypto'
import { redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { printableName } from '../../../lib/pdf-text'
import { courseEditorUrl } from './editor-links'

const text = (form, field) => String(form.get(field) ?? '').trim()
const back = (course, status) => redirect(courseEditorUrl(course, { view: 'certificate', status }))

const SIGNATURE_TYPES = {
  'image/png': { extension: 'png', valid: bytes => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { extension: 'jpg', valid: bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
}

// A whole percentage 0-100, or null when the field is left empty (not chosen yet).
function percent(form, field, course) {
  const value = text(form, field)
  if (value === '') return null
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number > 100) back(course, 'invalid')
  return number
}

function choice(form, field, allowed) {
  const value = text(form, field)
  return allowed.includes(value) ? value : null
}

// Optional text printed on the PDF: the PDF fonts draw Latin letters only.
function printed(form, field, max, course) {
  const value = text(form, field).replace(/\s+/g, ' ')
  if (!value) return null
  if (value.length > max) back(course, 'invalid')
  if (!printableName(value)) back(course, 'unprintable')
  return value
}

export async function saveCertificateSettings(course, form) {
  if (!isRecordId(course)) redirect('/dashboard/courses')
  const { client } = await requireCourseStaff(true)

  const awards = choice(form, 'certificate_enabled', ['yes', 'no'])
  const minMode = choice(form, 'min_score_mode', ['none', 'at_least'])
  let certificate_min_score = minMode === 'none' ? 0 : null
  if (minMode === 'at_least') {
    const value = Number(text(form, 'certificate_min_score'))
    if (!Number.isFinite(value) || value <= 0 || value > 100) back(course, 'invalid')
    certificate_min_score = Math.round(value * 100) / 100
  }
  const expiry = choice(form, 'expiry_mode', ['never', 'months'])
  let certificate_valid_months = expiry === 'never' ? 0 : null
  if (expiry === 'months') {
    const value = Number(text(form, 'certificate_valid_months'))
    if (!Number.isInteger(value) || value < 1 || value > 120) back(course, 'invalid')
    certificate_valid_months = value
  }
  const certificate_grades = []
  for (let index = 0; index < 6; index++) {
    const label = text(form, `grade_label_${index}`)
    const minimum = text(form, `grade_min_${index}`)
    if (!label && !minimum) continue
    const min = Number(minimum)
    if (!label || label.length > 40 || minimum === '' || !Number.isFinite(min) || min < 0 || min > 100) back(course, 'invalid-grades')
    if (!printableName(label)) back(course, 'unprintable')
    certificate_grades.push({ label, min: Math.round(min * 100) / 100 })
  }
  certificate_grades.sort((a, b) => b.min - a.min)
  const hours = choice(form, 'certificate_show_hours', ['yes', 'no'])

  const values = {
    certificate_enabled: awards === null ? null : awards === 'yes',
    certificate_lessons: percent(form, 'certificate_lessons', course),
    certificate_attendance: percent(form, 'certificate_attendance', course),
    certificate_quiz: choice(form, 'certificate_quiz', ['none', 'required', 'all', 'if_configured']),
    certificate_min_score,
    certificate_issue: choice(form, 'certificate_issue', ['auto', 'claim', 'approve']),
    certificate_valid_months,
    certificate_result_display: choice(form, 'certificate_result_display', ['none', 'score', 'grade', 'both']),
    certificate_grades: certificate_grades.length ? certificate_grades : null,
    certificate_show_hours: hours === null ? null : hours === 'yes',
    certificate_signatory_name: printed(form, 'certificate_signatory_name', 80, course),
    certificate_signatory_title: printed(form, 'certificate_signatory_title', 80, course),
    certificate_note: printed(form, 'certificate_note', 160, course),
  }
  if (values.certificate_quiz === 'none') values.certificate_min_score = 0

  const signature = form.get('signature')
  if (signature instanceof File && signature.size > 0) {
    const type = SIGNATURE_TYPES[signature.type]
    if (!type || signature.size > 1048576 || !type.valid(Buffer.from(await signature.slice(0, 8).arrayBuffer()))) back(course, 'invalid-signature')
    const path = `${course}/${randomUUID()}.${type.extension}`
    // Earlier signature files stay in storage: certificates already issued still print them.
    const { error } = await client.storage.from('certificate-media').upload(path, signature, { contentType: signature.type, cacheControl: '3600' })
    if (error) back(course, 'error')
    values.certificate_signature_path = path
  } else if (form.get('remove_signature') === 'on') {
    values.certificate_signature_path = null
  }

  const { error } = await client.from('courses').update(values).eq('id', course).select('id').single()
  if (error) back(course, error.code === '22023' ? (/grade/i.test(error.message) ? 'invalid-grades' : 'blocked') : 'error')
  back(course, 'saved')
}
