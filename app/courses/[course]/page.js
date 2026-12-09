import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { openLesson } from './actions'

export default async function CoursePage({ params }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const client = await sessionClient()
  if (!client) notFound()

  const { data: record, error } = await client.from('courses').select('id,title,summary')
    .eq('id', course).eq('status', 'published').maybeSingle()
  if (error) throw new Error('Course could not load')
  if (!record) notFound()

  const { data: { user } } = await client.auth.getUser()
  let enrolment, lessons, progress, loadError
  if (user) {
    const result = await client.from('course_enrolments').select('course_id')
      .eq('learner_id', user.id).eq('course_id', course).maybeSingle()
    enrolment = result.data
    loadError = result.error
  }
  if (enrolment) {
    const [learning, activity] = await Promise.all([
      client.from('lessons').select('id,title,module_title,position').eq('course_id', course)
        .order('position').order('id'),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course)
        .order('viewed_at', { ascending: false }).order('lesson_id'),
    ])
    lessons = learning.data
    progress = activity.data
    loadError = learning.error || activity.error
  }
  const recent = progress?.find(entry => lessons?.some(lesson => lesson.id === entry.lesson_id))
  const completed = new Set(progress?.filter(entry => entry.completed_at).map(entry => entry.lesson_id))
  return <main id="main" className="shell">
    <p><Link href="/">Course catalogue</Link></p>
    <h1>{record.title}</h1>
    {record.summary && <p className="course-copy">{record.summary}</p>}
    {loadError ? <p className="notice">Your course access could not be checked. Please try again.</p>
      : !user ? <p className="notice"><Link href="/account">Sign in</Link> to open your lessons.</p>
      : !enrolment ? <p className="notice">Course access is granted by Worxana. Contact your training coordinator to get enrolled.</p>
      : lessons.length === 0 ? <p className="notice">Lessons will appear here when Worxana publishes them.</p>
      : <section aria-labelledby="lesson-list">
        <h2 id="lesson-list">Lessons</h2>
        <p>{lessons.filter(lesson => completed.has(lesson.id)).length} of {lessons.length} completed</p>
        {recent && <Link className="button button-link" href={`/courses/${course}/lessons/${recent.lesson_id}`}>Resume learning</Link>}
        <ul>{lessons.map(lesson => <li key={lesson.id}>
          {lesson.module_title && <p className="hint">{lesson.module_title}</p>}
          <h3>{lesson.title}</h3>
          {completed.has(lesson.id) && <p className="hint">Completed</p>}
          <form action={openLesson.bind(null, course, lesson.id, false)} className="lesson-action">
            <button type="submit" className="button">Open lesson</button>
          </form>
        </li>)}</ul>
      </section>}
  </main>
}
