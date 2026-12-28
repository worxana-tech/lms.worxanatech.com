import { printableName } from '../../../lib/pdf-text.js'
import { indiaLocalInput, isIsoDate } from '../../../lib/dates.js'
import { quizChecklist } from './[course]/quiz/quiz-rules.js'

const field = (name, label, type, props = {}) => ({ name, label, type, ...props })
const text = (name, label, max, optional = false) => field(name, label, max > 250 ? 'textarea' : 'text', { max, optional })
const number = (name, label, min, max, step = 1, optional = false) => field(name, label, 'number', { min, max, step, optional })
const choice = (name, label, options, optional = false) => field(name, label, 'choice', { options: Object.entries(options), optional })
const yes = (name, label) => choice(name, label, { yes: 'Yes', no: 'No' })
const dateTime = (name, label) => field(name, label + ' (IST)', 'datetime-local', { optional: true })
const step = (id, title, ...fields) => ({ id, title, fields: fields.filter(Boolean) })

// One screen made of several groups of fields, checked and saved together. The rules stay with each group.
const merged = (id, title, ...parts) => ({ id, title, parts, fields: parts.flatMap(part => part.fields) })

// Quizzes: four steps. Each one is one or more groups of rules.
export function quizSteps(v, meta) {
  const parts = Object.fromEntries(quizParts(v, meta).map(part => [part.id, part]))
  return [
    merged('basics', 'Basics', parts.basics, parts.prerequisites),
    merged('attempts', 'Time and attempts', parts.time, parts.attempts, parts.taking),
    merged('results', 'Scoring and results', parts.scoring, parts.results),
    step('review', 'Review and publish'),
  ]
}

function quizParts(v, { lessons = [] } = {}) {
  const graded = v.kind === 'graded'
  const scored = graded || v.kind === 'practice'
  const modules = Object.fromEntries(lessons.filter(l => l.module_title).map(l => [l.module_title, l.module_title]))
  return [
    step('basics', 'Basics', text('title', 'Quiz title', 150),
      choice('kind', 'Quiz type', { practice: 'Practice', graded: 'Graded', survey: 'Survey or feedback' }),
      text('instructions', 'Instructions for learners', 4000, true),
      text('module_title', 'Module', 150, true),
      lessons.length && field('lesson_id', 'Related lesson', 'select', { options: lessons.map(l => [l.id, l.title]), optional: true })),
    step('time', 'Time', yes('timed', 'Time limit for the whole quiz'),
      v.timed === 'yes' && number('time_limit_minutes', 'Minutes allowed', 1, 240),
      choice('availability', 'When the quiz is open', { always: 'Always open', window: 'Set opening or closing times' }),
      v.availability === 'window' && dateTime('opens_at', 'Opens'),
      v.availability === 'window' && dateTime('closes_at', 'Closes')),
    step('scoring', 'Scoring', graded && choice('pass_mode', 'Pass mark type', { percent: 'Percentage', marks: 'Marks' }),
      graded && v.pass_mode === 'percent' && number('pass_percent', 'Pass mark (%)', 1, 100),
      graded && v.pass_mode === 'marks' && number('pass_marks', 'Pass mark (marks)', .01, 100000, .01),
      graded && yes('negative_marking', 'Negative marking'),
      graded && v.negative_marking === 'yes' && number('negative_ratio', 'Fraction deducted for a wrong answer', .01, 1, .01),
      scored && yes('partial_marks', 'Partial marks for multiple-choice questions')),
    step('attempts', 'Attempts',
      { ...number('attempt_limit', 'Attempts allowed', 1, 20), hint: 'Staff can unlock extra attempts for a learner.' },
      { ...number('cooldown_minutes', 'Wait between attempts in minutes', 0, 525600), hint: 'Enter 0 for no wait.' },
      scored && choice('score_policy', 'Score that counts', { highest: 'Highest', latest: 'Latest', first: 'First' }),
      graded && yes('retake_after_pass', 'Retake after passing')),
    step('results', 'Results', choice('result_timing', 'When results appear', {
      instant: 'After each question', submit: 'On submission', release: 'When released', close: 'When the quiz closes',
    }), v.result_timing === 'release' && dateTime('results_release_at', 'Release automatically'),
      scored && yes('show_score', 'Show the score'), graded && yes('show_pass_fail', 'Show pass or fail'),
      scored && yes('show_question_results', 'Show which questions were right or wrong'),
      scored && yes('show_correct_answers', 'Show correct answers'), scored && yes('show_explanations', 'Show explanations'),
      scored && (v.show_correct_answers === 'yes' || v.show_explanations === 'yes') &&
        choice('answer_reveal', 'When to reveal answers', { immediately: 'Immediately', after_pass: 'After passing', after_attempts: 'After all attempts' }),
      v.result_timing === 'instant' && yes('instant_retry', 'Allow changes after feedback')),
    step('taking', 'Taking the quiz', choice('navigation', 'Moving between questions', { free: 'In any order', forward: 'Forward only' }),
      yes('shuffle_questions', 'Shuffle questions'), yes('shuffle_choices', 'Shuffle choices'),
      choice('question_selection', 'Questions per attempt', { all: 'All questions', random: 'Random selection' }),
      v.question_selection === 'random' && number('draw_count', 'Number of questions', 1, 100),
      yes('tab_warning', 'Warn when leaving the tab')),
    step('prerequisites', 'Prerequisites', choice('prerequisite', 'What learners must finish first', {
      none: 'Nothing', lessons: 'A share of the lessons', ...(Object.keys(modules).length ? { module: 'A module' } : {}),
    }), v.prerequisite === 'lessons' && number('prerequisite_percent', 'Lessons completed (%)', 1, 100),
      v.prerequisite === 'module' && choice('prerequisite_module', 'Module to finish', modules),
      yes('show_rules', 'Show rules before starting')),
  ]
}

// Practice sets: four steps. The Admin chooses every rule; the engine's other settings are fixed for practice.
export function practiceSteps(v, { courses = [], topics = [] } = {}) {
  return [
    step('basics', 'Basics', text('title', 'Practice set title', 150),
      { ...text('practice_topic', 'Topic', 60), suggestions: topics, hint: 'Type a new topic or pick one you used before.' },
      text('instructions', 'Description for learners', 4000, true)),
    step('audience', 'Who can use it', choice('practice_audience', 'Who can practise', {
      free: 'Free for all signed-in learners', course: 'Only learners of one course',
    }), v.practice_audience === 'course' && field('practice_course_id', 'Course', 'select', {
      options: courses.map(c => [c.id, c.title]), placeholder: 'Choose a course',
    })),
    step('rules', 'Practice rules',
      choice('result_timing', 'Feedback', { instant: 'After each question', submit: 'At the end of the round' }),
      yes('reveal', 'Show correct answers and explanations'),
      choice('timed', 'Time limit for each round', { no: 'None', yes: 'Set minutes' }),
      v.timed === 'yes' && number('time_limit_minutes', 'Minutes allowed', 1, 240),
      choice('question_selection', 'Questions per round', { all: 'All questions', random: 'A random selection' }),
      v.question_selection === 'random' && number('draw_count', 'Number of questions', 1, 100),
      choice('attempts', 'Rounds allowed', { unlimited: 'Unlimited', limited: 'A set number' }),
      v.attempts === 'limited' && { ...number('attempt_limit', 'Rounds allowed per learner', 1, 20), hint: 'Staff can unlock extra rounds for a learner.' }),
    step('review', 'Review and publish'),
  ]
}

function certificateFields(v) {
  const active = v.certificate_enabled === 'yes'
  const grades = ['grade','both'].includes(v.certificate_result_display)
  const quiz = v.certificate_quiz && v.certificate_quiz !== 'none'
  return [yes('certificate_enabled', 'Award a certificate'), ...(!active ? [] : [
    number('certificate_lessons', 'Lessons completed (%)', 0, 100),
    number('certificate_attendance', 'Live sessions attended (%)', 0, 100),
    choice('certificate_quiz', 'Quizzes required', { none: 'None', required: 'Final assessment', all: 'All graded quizzes', if_configured: 'Final if configured' }),
    quiz && choice('minimum', 'Minimum score', { none: 'No minimum', score: 'Set a minimum' }),
    quiz && v.minimum === 'score' && number('certificate_min_score', 'Minimum score (%)', .01, 100, .01),
    choice('certificate_issue', 'How to issue certificates', { auto: 'Automatically', claim: 'Learner claims', approve: 'Staff approve' }),
    choice('expiry', 'Validity', { never: 'Never expires', months: 'Set number of months' }),
    v.expiry === 'months' && number('certificate_valid_months', 'Valid for (months)', 1, 120),
    choice('certificate_result_display', 'Result on certificate', { none: 'Neither', score: 'Score', grade: 'Grade', both: 'Both' }),
    ...(grades ? Array.from({ length: 6 }, (_, i) => [
      text('grade_label_' + i, 'Grade ' + (i + 1), 40, i > 0 && !v['grade_min_' + i]),
      number('grade_min_' + i, 'Minimum (%) for grade ' + (i + 1), 0, 100, .01, i > 0 && !v['grade_label_' + i]),
    ]).flat() : []),
    yes('certificate_show_hours', 'Show course hours'),
    text('certificate_signatory_name', 'Signatory name', 80, true), text('certificate_signatory_title', 'Signatory title', 80, true),
    text('certificate_note', 'Custom line', 160, true), field('signature', 'Signature image', 'file', { optional: true }),
    v.certificate_signature_path && yesOptional('remove_signature', 'Remove existing signature'),
  ])]
}

const yesOptional = (name, label) => choice(name, label, { yes: 'Remove', no: 'Keep' }, true)

export function courseSteps(v, { finance }) {
  return [
    step('basics', 'Basics', text('title', 'Course title', 150), text('category', 'Category', 100),
      choice('level', 'Level', { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' }), text('summary', 'Summary', 2000)),
    step('details', 'Details', text('description', 'Description', 12000), text('prerequisites', 'Prerequisites', 4000, true),
      text('outcomes', 'Learning outcomes', 4000), text('instructor', 'Instructor', 150), field('picture', 'Course picture', 'file', { optional: true })),
    step('about', 'About the course', text('language', 'Language', 40), number('total_hours', 'Total hours', 0, 166),
      number('total_minutes', 'Additional minutes', 0, 59, 1, true), number('weekly_effort_hours', 'Weekly effort (hours)', .5, 80, .5)),
    step('lessons', 'Lessons', choice('lesson_order', 'Lesson order', { free: 'Any order', sequential: 'In order' }),
      choice('lesson_release', 'How lessons are released', { all: 'All at once', date: 'Set dates per lesson', days: 'Days after enrolment' })),
    step('live', 'Live classes and recordings', number('join_window_minutes', 'Minutes before class to show Join', 0, 1440),
      choice('recording_access', 'Keep recordings available', { access: 'For the access period', days: 'For a set number of days' }),
      v.recording_access === 'days' && number('recording_days', 'Days after class', 1, 3650)),
    step('access', 'Enrolment and access', choice('enrolment_kind', 'How learners join', { open: 'Open enrolment', batches: 'In batches' }),
      choice('access_mode', 'Access period', { days: 'Days after enrolment', date: 'Until a date',
        ...(v.enrolment_kind === 'batches' ? { batch_end: 'Until the batch ends' } : {}) }),
      v.access_mode === 'days' && number('default_access_days', 'Days of access', 1, 3650),
      v.access_mode === 'date' && field('access_until', 'Last day of access (IST)', 'date'),
      v.access_mode === 'batch_end' && number('access_after_end_days', 'Days after the batch ends', 0, 3650),
      choice('after_expiry', 'What learners keep after access ends', { results: 'Results and certificate', read: 'Read-only lessons as well' })),
    step('certificate', 'Certificate', ...certificateFields(v)),
    step('notifications', 'Notifications', yes('notify_class', 'Class reminder'),
      v.notify_class === 'yes' && number('reminder_minutes', 'Minutes before class', 5, 1440),
      yes('notify_lesson', 'New lesson notice'), yes('notify_access', 'Access ending notice'),
      v.notify_access === 'yes' && number('warning_days', 'Days before access ends', 1, 60),
      yes('notify_results', 'Results notice'), yes('notify_certificate', 'Certificate notice')),
    ...(finance ? [step('price', 'Price', choice('pricing', 'Course price', { paid: 'Paid', free: 'Free', staff: 'Staff enrolment only' }),
      v.pricing === 'paid' && number('price', 'Price in INR', 1, 1000000, .01),
      v.pricing === 'paid' && number('tax', 'Approved tax rate (%)', 0, 100, .01),
      v.pricing === 'paid' && choice('returning', 'Returning learners', { normal: 'Normal price', fixed: 'Fixed price', percent: 'Percentage off' }),
      v.pricing === 'paid' && ['fixed','percent'].includes(v.returning) &&
        number('returning_value', v.returning === 'fixed' ? 'Returning price in INR' : 'Discount (%)', v.returning === 'fixed' ? 0 : .01, v.returning === 'fixed' ? Number(v.price || 1000000) : 100, .01),
      text('reason', 'Reason for pricing decision', 500))] : []),
    step('review', 'Review and publish'),
  ]
}

// Settings topics for a course that already exists. Each one is one or more setup steps saved together,
// so the fields, conditions and checks stay in one place.
const TOPIC_STEPS = {
  'about-course': ['About', 'basics', 'details', 'about'],
  'lesson-rules': ['Lesson rules', 'lessons', 'live'],
  enrolment: ['Enrolment', 'access'],
  certificate: ['Certificate', 'certificate'],
  notifications: ['Notifications', 'notifications'],
}

export function courseTopics(v, meta) {
  const steps = courseSteps(v, meta)
  return Object.entries(TOPIC_STEPS).map(([id, [title, ...parts]]) => merged(id, title, ...parts.map(part => steps.find(s => s.id === part))))
}

export const stepTopic = step => Object.keys(TOPIC_STEPS).find(id => TOPIC_STEPS[id].slice(1).includes(step))

export function setupValues(record, kind) {
  const v = {}
  for (const [name, value] of Object.entries(record)) {
    v[name] = value == null ? '' : typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)
  }
  if (kind === 'practice') {
    v.reveal = record.show_correct_answers == null ? '' : record.show_correct_answers ? 'yes' : 'no'
    v.attempts = record.unlimited_attempts ? 'unlimited' : record.attempt_limit ? 'limited' : ''
  } else if (kind === 'quiz') {
    for (const key of ['opens_at', 'closes_at', 'results_release_at']) v[key] = indiaLocalInput(record[key])
  } else {
    v.access_until = indiaLocalInput(record.access_until).slice(0, 10)
    if (record.duration_minutes != null) {
      v.total_hours = String(Math.floor(record.duration_minutes / 60))
      v.total_minutes = String(record.duration_minutes % 60)
    }
    if (record.certificate_valid_months != null) v.expiry = record.certificate_valid_months ? 'months' : 'never'
    if (record.certificate_min_score != null) v.minimum = Number(record.certificate_min_score) ? 'score' : 'none'
    for (const [i, grade] of (record.certificate_grades || []).entries()) {
      v['grade_label_' + i] = grade.label
      v['grade_min_' + i] = String(grade.min)
    }
    if (record.price_paise) {
      v.pricing = 'paid'
      v.price = String(record.price_paise / 100)
      v.tax = String(record.tax_basis_points / 100)
      v.returning = record.returning_price_kind || 'normal'
      v.returning_value = record.returning_price_value == null ? '' : String(record.returning_price_value / 100)
    } else if (record.free_enrolment) v.pricing = 'free'
    else if (record.price_chosen_at) v.pricing = 'staff'
  }
  return v
}

export function validateStep(step, v, meta, submitting = false) {
  if (step.parts) return Object.assign({}, ...step.parts.map(part => validateStep(part, v, meta, submitting)))
  const errors = {}
  for (const f of step.fields) {
    const value = v[f.name]?.trim()
    if (f.name === 'reason' && !submitting && v.pricing) continue
    if (!value) {
      if (!f.optional) errors[f.name] = f.name === 'attempt_limit' ? 'Choose how many attempts learners get.'
        : (f.options ? 'Choose ' : 'Enter ') + f.label.toLowerCase() + '.'
      continue
    }
    if (f.options && !f.options.some(([key]) => key === value)) errors[f.name] = 'Choose an available option.'
    if (f.type === 'number') {
      const n = Number(value)
      if (!Number.isFinite(n) || n < f.min || n > f.max || Math.abs(n / f.step - Math.round(n / f.step)) > 1e-6)
        errors[f.name] = 'Enter ' + (f.step === 1 ? 'a whole number' : 'a number') + ' from ' + f.min + ' to ' + f.max + '.'
    } else if (value.length > f.max) errors[f.name] = 'Use at most ' + f.max + ' characters.'
    if (/^(certificate_signatory_|certificate_note|grade_label_)/.test(f.name) && !printableName(value)) errors[f.name] = 'Use Latin characters that the certificate can print.'
    if (f.type === 'datetime-local' && (!isIsoDate(value.slice(0,10)) || !/^.{10}T([01]\d|2[0-3]):[0-5]\d$/.test(value))) errors[f.name] = 'Enter a valid date and time.'
  }
  if (step.id === 'scoring' && !v.kind) errors.kind = 'Choose a quiz type in Basics first.'
  if (step.id === 'time' && v.availability === 'window') {
    if (!v.opens_at && !v.closes_at) errors.opens_at = 'Enter an opening or closing time.'
    if (v.opens_at && v.closes_at && v.closes_at <= v.opens_at) errors.closes_at = 'Close the quiz after it opens.'
  }
  if (step.id === 'results' && v.result_timing === 'close' && (v.availability !== 'window' || !v.closes_at))
    errors.result_timing = 'Set a closing time in Time and attempts or choose another release option.'
  if (step.id === 'about' && v.total_hours) {
    const minutes = Number(v.total_hours) * 60 + Number(v.total_minutes || 0)
    if (minutes < 1 || minutes > 10000) errors.total_hours = 'Enter a duration from 1 to 10,000 minutes.'
  }
  if (step.id === 'access') {
    if (v.access_mode === 'date' && (!isIsoDate(v.access_until) || Date.parse(v.access_until + 'T23:59:59+05:30') <= Date.now()))
      errors.access_until = 'Choose an access end date in the future.'
    if (v.enrolment_kind === 'batches' && !meta.batchCount) errors.enrolment_kind = 'Add at least one batch before continuing.'
  }
  if (step.id === 'certificate') {
    const used = new Set()
    for (const f of step.fields.filter(f => f.name.startsWith('grade_min_') && v[f.name])) {
      if (used.has(Number(v[f.name]))) errors[f.name] = 'Give each grade a different minimum.'
      used.add(Number(v[f.name]))
    }
  }
  return errors
}

export function setupSteps(v, meta) {
  return meta.kind === 'quiz' ? quizSteps(v, meta) : meta.kind === 'practice' ? practiceSteps(v, meta) : courseSteps(v, meta)
}

export function pendingSteps(v, meta) {
  const missing = setupSteps(v, meta).filter(s => Object.keys(validateStep(s, v, meta)).length)
  if ((meta.kind === 'quiz' || meta.kind === 'practice') && meta.questionProblems?.length) missing.push({ id: 'questions', title: 'Questions' })
  if (meta.kind === 'course' && !meta.finance && !v.pricing) missing.push({ id: 'price', title: 'Price' })
  return missing
}

export function questionProblems(quiz, questions) {
  return quizChecklist(quiz, questions).filter(item => item.section === 'Questions' && !item.done).map(item => item.label)
}
