import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { openLesson } from '../../actions'
import { dateTimeInIndia } from '../../../../../lib/dates'

export default async function LessonPage({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client, user } = await requireLearnerSession()
  const [entry, enrolment, progress, attendance] = await Promise.all([
    client.from('lessons').select('title,module_title,body,drive_url,meet_url,has_handout,session_starts_at')
      .eq('course_id', course).eq('id', lesson).eq('published', true).maybeSingle(),
    client.rpc('has_course_access', { course }),
    client.from('lesson_progress').select('completed_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.from('course_attendance').select('marked_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
  ])
  if (entry.error || enrolment.error || progress.error) throw new Error('Lesson could not load')
  if (!entry.data || !enrolment.data) notFound()
  const record = entry.data
  const query = await searchParams
  const startsAt = record.session_starts_at && Date.parse(record.session_starts_at)
  const upcoming = startsAt && startsAt > Date.now()
  const completedAt = progress.data?.completed_at
  const completed = completedAt && (!startsAt || Date.parse(completedAt) >= startsAt)
  return <main id="main" className="shell">
    <p><Link href={`/courses/${course}`}>Back to course</Link></p>
    {record.module_title && <p className="subject">{record.module_title}</p>}
    <h1>{record.title}</h1>
    <article className="panel">
      {record.body && <p className="course-copy">{record.body}</p>}
      {record.session_starts_at && <p>Session <time dateTime={record.session_starts_at}>{dateTimeInIndia(record.session_starts_at)} IST</time></p>}
      <div className="account-links">
        {record.drive_url && <a href={record.drive_url}>Watch the recording</a>}
        {record.meet_url && <a href={record.meet_url}>Join on Google Meet</a>}
        {record.has_handout && <a href={`/courses/${course}/lessons/${lesson}/handout`}>Download the PDF</a>}
      </div>
      {query.progress === 'error' && <p className="notice" role="status">Progress could not be saved. Please try again.</p>}
      {attendance.data && (!startsAt || Date.parse(attendance.data.marked_at) >= startsAt) && <p>Google Meet attendance recorded</p>}
      {upcoming || query.progress === 'early' ? <p role="status">You can mark this lesson complete after the session starts.</p>
        : completed ? <p role="status">Lesson completed</p>
        : <form className="lesson-action" action={openLesson.bind(null, course, lesson, true)}>
          <button className="button">Mark complete</button>
        </form>}
    </article>
  </main>
}
