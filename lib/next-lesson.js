export function nextCourseLesson(lessons, progress, now = Date.now()) {
  const completedAt = new Map(progress.map(entry => [entry.lesson_id, entry.completed_at]))
  const eligible = lessons.filter(lesson => {
    const startsAt = lesson.session_starts_at && Date.parse(lesson.session_starts_at)
    const completed = completedAt.get(lesson.id)
    return !lesson.is_special && !lesson.locked && (!startsAt || startsAt <= now) &&
      (!completed || (startsAt && Date.parse(completed) < startsAt))
  })
  const recent = progress[0]?.lesson_id
  return eligible.find(lesson => lesson.id === recent) ?? eligible[0]
}
