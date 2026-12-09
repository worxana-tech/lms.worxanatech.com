import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { joinCourse, openLesson } from './actions'
import { startOrder } from '../../dashboard/orders/actions'
import { formatInr } from '../../../lib/money'

export default async function CoursePage({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const client = await sessionClient()
  if (!client) notFound()

  const { data: record, error } = await client.from('courses').select('id,title,summary,price_paise,free_enrolment')
    .eq('id', course).eq('status', 'published').maybeSingle()
  if (error) throw new Error('Course could not load')
  if (!record) notFound()

  const { data: { user } } = await client.auth.getUser()
  let enrolment, lessons, progress, quizAvailable, loadError
  if (user) {
    const result = await client.from('course_enrolments').select('course_id')
      .eq('learner_id', user.id).eq('course_id', course).maybeSingle()
    enrolment = result.data
    loadError = result.error
  }
  if (enrolment) {
    const [learning, activity, quiz] = await Promise.all([
      client.from('lessons').select('id,title,module_title,position').eq('course_id', course)
        .order('position').order('id'),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course)
        .order('viewed_at', { ascending: false }).order('lesson_id'),
      client.rpc('can_take_quiz', { course }),
    ])
    lessons = learning.data
    progress = activity.data
    quizAvailable = quiz.data
    loadError = learning.error || activity.error
  }
  const recent = progress?.find(entry => lessons?.some(lesson => lesson.id === entry.lesson_id))
  const completed = new Set(progress?.filter(entry => entry.completed_at).map(entry => entry.lesson_id))
  const { order } = await searchParams
  return <main id="main" className="shell">
    <p><Link href="/">Course catalogue</Link></p>
    <h1>{record.title}</h1>
    {record.summary && <p className="course-copy">{record.summary}</p>}
    {quizAvailable && <p><Link href={`/courses/${course}/quiz`}>Course assessment</Link></p>}
    {loadError ? <p className="notice">Your course access could not be checked. Please try again.</p>
      : !user ? <p className="notice"><Link href="/account">Sign in</Link> to open your lessons.</p>
      : !enrolment ? <div className="notice">
        {order === 'unavailable' && <p role="status">This order could not be opened. Contact your training coordinator if you need help.</p>}
        {record.price_paise ? <form action={startOrder.bind(null, course)}>
          <button className="button">Start order · {formatInr(record.price_paise)}</button>
        </form> : record.free_enrolment ? <form action={joinCourse.bind(null, course)}>
          <button className="button">Enrol for free</button>
        </form> : <p>Contact your Worxana training coordinator to get enrolled.</p>}
      </div>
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
