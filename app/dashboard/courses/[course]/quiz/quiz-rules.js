// Labels and the setup checklist shown to staff. The database applies the same rules when a quiz is
// published (public.quiz_setup_missing and public.quiz_question_problems); this copy only explains them.

export const KIND_LABELS = { graded: 'Graded', practice: 'Practice', survey: 'Survey' }
export const QUESTION_KINDS = {
  single: 'Single choice', multiple: 'Multiple choice', true_false: 'True or false', short_text: 'Short written answer', number: 'Number answer',
}

const set = value => value !== null && value !== undefined && value !== ''

export function quizChecklist(quiz, questions = []) {
  const graded = quiz.kind === 'graded'
  const scored = quiz.kind === 'graded' || quiz.kind === 'practice'
  const items = [
    ['Basics', 'Quiz type', set(quiz.kind)],
    graded && ['Scoring', 'Pass mark type', set(quiz.pass_mode)],
    graded && quiz.pass_mode === 'percent' && ['Scoring', 'Pass mark (%)', set(quiz.pass_percent)],
    graded && quiz.pass_mode === 'marks' && ['Scoring', 'Pass mark (marks)', set(quiz.pass_marks)],
    graded && ['Scoring', 'Negative marking', set(quiz.negative_marking)],
    quiz.negative_marking && ['Scoring', 'Marks deducted for a wrong answer', set(quiz.negative_ratio)],
    scored && ['Scoring', 'Partial marks', set(quiz.partial_marks)],
    ['Attempts', 'Attempts allowed', set(quiz.attempt_limit) || quiz.unlimited_attempts === true],
    ['Attempts', 'Wait between attempts', set(quiz.cooldown_minutes)],
    graded && ['Attempts', 'Retake after passing', set(quiz.retake_after_pass)],
    scored && ['Attempts', 'Score that counts', set(quiz.score_policy)],
    ['Results', 'When results appear', set(quiz.result_timing)],
    quiz.result_timing === 'close' && ['Results', 'A closing time (results appear when the quiz closes)',
      quiz.availability === 'window' && set(quiz.closes_at)],
    scored && ['Results', 'What the result screen shows', [quiz.show_score, quiz.show_question_results,
      quiz.show_correct_answers, quiz.show_explanations].every(set)],
    graded && ['Results', 'Show pass or fail', set(quiz.show_pass_fail)],
    (quiz.show_correct_answers || quiz.show_explanations) && ['Results', 'When answers are revealed', set(quiz.answer_reveal)],
    quiz.result_timing === 'instant' && ['Results', 'Changing an answer after feedback', set(quiz.instant_retry)],
    ['Delivery', 'Moving between questions', set(quiz.navigation)],
    ['Delivery', 'Shuffling', set(quiz.shuffle_questions) && set(quiz.shuffle_choices)],
    ['Delivery', 'Questions in each attempt', set(quiz.question_selection)],
    quiz.question_selection === 'random' && ['Delivery', 'Number of random questions', set(quiz.draw_count)],
    ['Delivery', 'Warning when the learner leaves the tab', set(quiz.tab_warning)],
    ['Delivery', 'Time limit', set(quiz.timed)],
    quiz.timed && ['Delivery', 'Minutes allowed', set(quiz.time_limit_minutes)],
    ['Availability', 'When the quiz is open', set(quiz.availability)],
    quiz.availability === 'window' && ['Availability', 'Opening or closing time', set(quiz.opens_at) || set(quiz.closes_at)],
    ['Availability', 'What learners finish first', set(quiz.prerequisite)],
    quiz.prerequisite === 'lessons' && ['Availability', 'Lessons completed first (%)', set(quiz.prerequisite_percent)],
    quiz.prerequisite === 'module' && ['Availability', 'Module to finish first', set(quiz.prerequisite_module)],
    ['Availability', 'Show the rules to learners', set(quiz.show_rules)],
  ].filter(Boolean)
  const pool = questions.filter(question => question.active)
  const choice = ['single', 'multiple', 'true_false']
  items.push(['Questions', 'Add an active question', pool.length > 0])
  if (quiz.course_id === null && pool.some(question => question.kind === 'short_text'))
    items.push(['Questions', 'Practice sets check answers automatically, so change or remove the text questions', false])
  if (quiz.kind !== 'survey') {
    if (pool.some(question => choice.includes(question.kind))) {
      items.push(['Questions', 'Mark the correct answer for every choice question',
        pool.every(question => !choice.includes(question.kind) || question.correct_choices?.length > 0)])
    }
    if (pool.some(question => question.kind === 'number')) {
      items.push(['Questions', 'Give the answer for every number question',
        pool.every(question => question.kind !== 'number' || set(question.number_answer))])
    }
  } else if (pool.some(question => question.kind === 'number')) {
    items.push(['Questions', 'Surveys cannot use number questions', false])
  }
  if (quiz.question_selection === 'random' && set(quiz.draw_count)) {
    items.push(['Questions', 'The random draw fits the question bank', quiz.draw_count <= pool.length])
  }
  return items.map(([section, label, done]) => ({ section, label, done: Boolean(done) }))
}

export function describeWait(minutes) {
  if (!minutes) return 'No wait'
  if (minutes % 1440 === 0) return `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'}`
  if (minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

export const RESULT_TIMING_LABELS = {
  instant: 'After each question', submit: 'After submitting the quiz', release: 'When staff release them', close: 'After the quiz closes',
}
