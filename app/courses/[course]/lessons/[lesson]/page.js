import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { openLesson } from '../../actions'

export default async function LessonPage({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client, user } = await requireLearnerSession()
  const [entry, enrolment, progress, attendance] = await Promise.all([
    client.from('lessons').select('title,module_title,body,drive_url,meet_url,has_handout')
      .eq('course_id', course).eq('id', lesson).eq('published', true).maybeSingle(),
    client.from('course_enrolments').select('course_id').eq('course_id', course).eq('learner_id', user.id).maybeSingle(),
    client.from('lesson_progress').select('completed_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.from('course_attendance').select('marked_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
  ])
  if (entry.error || enrolment.error || progress.error) throw new Error('Lesson could not load')
  if (!entry.data || !enrolment.data) notFound()
  const record = entry.data
  const query = await searchParams
  return <main id="main" className="shell">
    <p><Link href={`/courses/${course}`}>Back to course</Link></p>
    {record.module_title && <p className="subject">{record.module_title}</p>}
    <h1>{record.title}</h1>
    <article className="panel">
      {record.body && <p className="course-copy">{record.body}</p>}
      <div className="account-links">
        {record.drive_url && <a href={record.drive_url}>Watch the recording</a>}
        {record.meet_url && <a href={record.meet_url}>Join on Google Meet</a>}
        {record.has_handout && <a href={`/courses/${course}/lessons/${lesson}/handout`}>Download the PDF</a>}
      </div>
      {query.progress === 'error' && <p className="notice" role="status">Progress could not be saved. Please try again.</p>}
      {attendance.data && <p>Google Meet attendance recorded</p>}
      {progress.data?.completed_at ? <p role="status">Lesson completed</p>
        : <form className="lesson-action" action={openLesson.bind(null, course, lesson, true)}>
          <button className="button">Mark complete</button>
        </form>}
    </article>
  </main>
}
