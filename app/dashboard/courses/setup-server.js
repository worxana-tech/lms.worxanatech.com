import 'server-only'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { coursePicture } from './picture'
import { saveSignature } from './certificate-actions'
import { courseTopics, pendingSteps, questionProblems, setupSteps, setupValues, validateStep } from './setup-fields'

function databaseError(error, step) {
  const message = error?.message || ''
  if (/open orders/i.test(message)) return { enrolment_kind: 'Approve or close open orders before switching to batches.' }
  if (/batch/i.test(message)) return { enrolment_kind: 'Add an active batch and check its access period.' }
  if (/grade/i.test(message)) return { grade_label_0: 'Check grade labels and minimum scores.' }
  if (/lesson from/i.test(message)) return { lesson_id: 'Choose a lesson from this course.' }
  if (/question|answer|draw/i.test(message)) return { questions: 'Check the active questions, answers and draw size in Questions.' }
  if (/pass mark/i.test(message)) return { pass_marks: 'Check the pass mark against the available marks.' }
  if (/access end date/i.test(message)) return { access_until: 'Choose an access end date in the future.' }
  if (/opening|closing|quiz_window_order/i.test(message)) return { closes_at: 'Check the opening and closing times.' }
  if (/tax rate/i.test(message)) return { tax: 'Enter a tax rate from 0 to 100.' }
  if (/returning_price/i.test(message)) return { returning_value: 'Check the returning learner discount.' }
  return { [step.fields[0]?.name || 'review']: error?.code === '22023'
    ? 'Check this choice against the publishing requirements.'
    : 'The change could not be confirmed. Reload and try again.' }
}

function convert(f, value) {
  if (!value) return f.type === 'text' || f.type === 'textarea' ? '' : null
  if (f.type === 'number') return Number(value)
  if (f.type === 'date') return value + 'T23:59:59+05:30'
  if (f.type === 'datetime-local') return value + ':00+05:30'
  if (f.type === 'choice' && f.options?.[0]?.[0] === 'yes' && f.name !== 'prerequisite_module') return value === 'yes'
  return value
}

// Practice sets: the Admin's four steps map onto the shared quiz engine.
function practiceColumns(step, v) {
  if (step.id === 'basics') return { title: v.title, practice_topic: v.practice_topic, instructions: v.instructions || '' }
  if (step.id === 'audience')
    return { practice_audience: v.practice_audience, practice_course_id: v.practice_audience === 'course' ? v.practice_course_id : null }
  if (step.id !== 'rules') return {}
  const reveal = v.reveal === 'yes'
  const timed = v.timed === 'yes'
  const unlimited = v.attempts === 'unlimited'
  return {
    // Feedback after each question runs as Check, then Next; feedback at the end shows the whole round as one form.
    result_timing: v.result_timing, instant_retry: v.result_timing === 'instant' ? false : null,
    navigation: v.result_timing === 'instant' ? 'forward' : 'free',
    show_correct_answers: reveal, show_explanations: reveal, answer_reveal: reveal ? 'immediately' : null,
    timed, time_limit_minutes: timed ? Number(v.time_limit_minutes) : null,
    question_selection: v.question_selection, draw_count: v.question_selection === 'random' ? Number(v.draw_count) : null,
    unlimited_attempts: unlimited, attempt_limit: unlimited ? null : Number(v.attempt_limit),
  }
}

// Engine settings that are not practice concepts: no waiting, no grading rules, nothing to unlock first.
const PRACTICE_ENGINE = {
  kind: 'practice', course_id: null, is_final: false, cooldown_minutes: 0, score_policy: 'highest', show_score: true,
  show_question_results: true, navigation: 'free', shuffle_questions: false, shuffle_choices: false, tab_warning: false,
  partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true,
}

// Write only this topic. Derive dependent columns from the validated active controls.
function columns(step, v, quiz) {
  if (step.parts) return Object.assign({}, ...step.parts.map(part => columns(part, v, quiz)))
  const row = Object.fromEntries(step.fields.filter(f => f.type !== 'file').map(f => [f.name, convert(f, v[f.name])]))
  if (step.id === 'basics' && quiz) {
    row.module_title ||= null
    if (row.kind !== 'graded') Object.assign(row, { pass_mode: null, pass_percent: null, pass_marks: null,
      retake_after_pass: null, show_pass_fail: null, negative_marking: null, negative_ratio: null })
    if (row.kind === 'survey') Object.assign(row, { score_policy: null, show_score: null, show_question_results: null,
      show_correct_answers: null, show_explanations: null, answer_reveal: null, partial_marks: null })
  }
  if (step.id === 'time' && row.availability !== 'window') Object.assign(row, { opens_at: null, closes_at: null })
  if (step.id === 'results') {
    if (row.result_timing !== 'instant') row.instant_retry = null
    if (row.result_timing !== 'release') row.results_release_at = null
    if (!row.show_correct_answers && !row.show_explanations) row.answer_reveal = null
  }
  if (step.id === 'about') {
    row.duration_minutes = 60 * row.total_hours + (row.total_minutes || 0)
    delete row.total_hours
    delete row.total_minutes
  }
  if (step.id === 'live' && row.recording_access !== 'days') row.recording_days = null
  if (step.id === 'access') {
    if (row.access_mode !== 'days') row.default_access_days = null
    if (row.access_mode !== 'date') row.access_until = null
    if (row.access_mode !== 'batch_end') row.access_after_end_days = null
  }
  if (step.id === 'certificate' && row.certificate_enabled) {
    if (row.minimum !== 'score') row.certificate_min_score = 0
    if (row.expiry === 'never') row.certificate_valid_months = 0
    delete row.minimum
    delete row.expiry
    const grades = []
    for (let i = 0; i < 6; i++) {
      const label = row['grade_label_' + i]
      if (label) grades.push({ label, min: row['grade_min_' + i] })
      delete row['grade_label_' + i]
      delete row['grade_min_' + i]
    }
    row.certificate_grades = grades.length ? grades.sort((a,b) => b.min - a.min) : null
    if (row.remove_signature) row.certificate_signature_path = null
    delete row.remove_signature
    for (const key of ['certificate_signatory_name','certificate_signatory_title','certificate_note']) row[key] ||= null
  }
  if (step.id === 'notifications') {
    if (!row.notify_class) row.reminder_minutes = null
    if (!row.notify_access) row.warning_days = null
  }
  return row
}

export async function practiceMeta(client) {
  const [courses, topics] = await Promise.all([
    client.from('courses').select('id,title,status').neq('status', 'archived').order('title').limit(500),
    client.from('course_quizzes').select('practice_topic').is('course_id', null).not('practice_topic', 'is', null).limit(1000),
  ])
  if (courses.error || topics.error) return null
  return { courses: courses.data.map(({ id, title }) => ({ id, title })),
    topics: [...new Set(topics.data.map(row => row.practice_topic))].sort((a, b) => a.localeCompare(b)) }
}

export async function persistStep(kind, course, quizId, topic, form) {
  const practice = kind === 'practice'
  const quiz = kind === 'quiz' || practice
  const id = quiz ? quizId : course
  if ((kind === 'quiz' && !isRecordId(course)) || (id !== null && !isRecordId(id)) || (!id && topic !== 'basics'))
    return { errors: { review: 'Open the editor again.' } }
  const { client, role, user } = await requireCourseStaff(true)
  const table = quiz ? 'course_quizzes' : 'courses'
  const scoped = query => practice ? query.eq('id', id).is('course_id', null)
    : quiz ? query.eq('id', id).eq('course_id', course) : query.eq('id', id)
  const [record, lessons, questions, batches, extra] = await Promise.all([
    id ? scoped(client.from(table).select('*')).single() : { data: {} },
    kind === 'quiz' ? client.from('lessons').select('id,title,module_title').eq('course_id', course) : null,
    quiz && id ? client.from('quiz_questions').select('kind,active,correct_choices,number_answer').eq('quiz_id', id) : null,
    !quiz && id ? client.from('course_batches').select('id').eq('course_id', course).is('archived_at', null).limit(1) : null,
    practice ? practiceMeta(client) : null,
  ])
  if ([record, lessons, questions, batches].some(result => result?.error) || (practice && !extra))
    return { errors: { review: 'Reload the editor to check the latest settings.' } }
  const meta = { kind, finance: role === 'super_admin', lessons: lessons?.data, batchCount: batches?.data?.length, ...extra,
    questionProblems: quiz ? questionProblems(record.data, questions?.data ?? []) : [] }
  const current = setupValues(record.data, kind)
  const fields = values => [...setupSteps(values, meta), ...(kind === 'course' && id ? courseTopics(values, meta) : [])].find(s => s.id === topic)
  const original = fields(current)
  if (!original) return { errors: { review: 'This step is unavailable for your role.' } }
  if (topic === 'review') {
    const missing = pendingSteps(current, meta)
    if (missing.length) {
      const errors = {}
      for (const step of missing) {
        if (step.id === 'questions') errors.questions = 'Complete the active questions and their answers.'
        else if (step.fields) Object.assign(errors, validateStep(step, current, meta))
        else errors.review = 'The Super Admin sets the price.'
      }
      return { missing: missing.map(({ id, title }) => ({ id, title })), errors }
    }
    const { error } = await scoped(client.from(table).update(quiz ? { published: true } : { status: 'published' })).select('id').single()
    return error ? { errors: databaseError(error, original) } : { published: true, id }
  }
  if (form.get('checkOnly') === 'yes') {
    const errors = validateStep(original, current, meta)
    return Object.keys(errors).length ? { errors } : { id, values: current, questionProblems: meta.questionProblems }
  }
  // Read conditional fields from the submitted step only. Never trust browser role or other topics.
  const submitted = { ...current }
  for (let pass = 0; pass < 4; pass++) {
    for (const f of fields(submitted).fields) {
      if (f.type !== 'file') submitted[f.name] = String(form.get(f.name) ?? '').trim()
    }
  }
  const step = fields(submitted)
  const errors = validateStep(step, submitted, meta, true)
  if (Object.keys(errors).length) return { errors }
  const row = practice ? practiceColumns(step, submitted) : columns(step, submitted, quiz)
  const holds = part => topic === part || step.parts?.some(s => s.id === part)
  if (holds('details')) {
    const picture = await coursePicture(client, user, form.get('picture'))
    if (picture.error) return { errors: { picture: picture.error === 'invalid-picture'
      ? 'Choose a PNG, JPEG or WebP image up to 2 MB.' : 'Upload failed. Choose the image again.' } }
    Object.assign(row, picture)
  }
  if (holds('certificate') && row.certificate_enabled) {
    const signature = await saveSignature(client, course, form.get('signature'))
    if (signature.error) return { errors: { signature: signature.error } }
    Object.assign(row, signature)
  }
  if (topic === 'price') {
    const paid = row.pricing === 'paid'
    const { error } = await client.rpc('choose_course_price', {
      course, allow_free: row.pricing === 'free', price: paid ? Math.round(row.price * 100) : null,
      returning_kind: paid && row.returning !== 'normal' ? row.returning : null,
      returning_value: row.returning_value == null ? null : Math.round(row.returning_value * 100),
      basis_points: paid ? Math.round(row.tax * 100) : 0, reason: row.reason,
    })
    if (error) return { errors: databaseError(error, step) }
    return { id, values: { ...current, ...Object.fromEntries(step.fields.map(f => [f.name, submitted[f.name]])) } }
  }
  if (!id && practice) Object.assign(row, PRACTICE_ENGINE)
  if (!id && kind === 'quiz') {
    const last = await client.from(table).select('position').eq('course_id', course).order('position', { ascending: false }).limit(1)
    if (last.error) return { errors: { title: 'Could not check the quiz order. Please try again.' } }
    Object.assign(row, { course_id: course, position: Math.min((last.data[0]?.position ?? 0) + 1, 999), is_final: false })
  }
  if (!id && !quiz) row.status = 'draft'
  if (!Object.keys(row).length) return { id, values: current }
  const write = id ? scoped(client.from(table).update(row)) : client.from(table).insert(row)
  const { data, error } = await write.select('*').single()
  if (error || !data) return { errors: databaseError(error, step) }
  return { id: data.id, values: setupValues(data, kind),
    questionProblems: quiz ? questionProblems(data, questions?.data ?? []) : [] }
}
