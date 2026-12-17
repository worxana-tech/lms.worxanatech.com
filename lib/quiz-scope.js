import { isRecordId } from './course-access'

// Course quizzes are scoped by their course id. Practice sets belong to no course, so the
// question editor and imports address them with the fixed scope "practice".
export const PRACTICE = 'practice'

export const isQuizScope = scope => scope === PRACTICE || isRecordId(scope)

export function scopeQuiz(query, scope) {
  return scope === PRACTICE ? query.is('course_id', null) : query.eq('course_id', scope)
}

export const scopeCourse = scope => (scope === PRACTICE ? null : scope)
