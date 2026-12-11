import { Suspense } from 'react'
import { PageLoading } from '../../../../page-loading'
import Link from 'next/link'
import Markdown from 'react-markdown'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { openLesson } from '../../actions'
import { dateTimeInIndia } from '../../../../../lib/dates'

function drivePreview(link) {
  if (!link) return null
  const url = new URL(link)
  if (url.origin !== 'https://drive.google.com') return null
  const file = url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1]
    ?? (['/open', '/uc'].includes(url.pathname) ? url.searchParams.get('id') : null)
  return file && /^[\w-]+$/.test(file) ? `https://drive.google.com/file/d/${file}/preview` : null
}

export default async function LessonPage({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client, user } = await requireLearnerSession()
  const lessonDetails = Promise.all([
    client.from('lesson_progress').select('completed_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.from('course_attendance').select('marked_at,present').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.rpc('read_lesson_recording', { course, lesson }),
  ])
  const [entry, enrolment] = await Promise.all([
    client.from('lessons').select('title,module_title,body,meet_url,has_handout,session_starts_at')
      .eq('course_id', course).eq('id', lesson).eq('published', true).maybeSingle(),
    client.rpc('has_course_access', { course }),
  ])
  if (entry.error || enrolment.error) throw new Error('Lesson could not load')
  if (!entry.data || !enrolment.data) notFound()
  return <Suspense fallback={<PageLoading label="Opening lesson…" />}>
    <LessonContent course={course} lesson={lesson} record={entry.data} searchParams={searchParams} lessonDetails={lessonDetails} />
  </Suspense>
}

async function LessonContent({ course, lesson, record, searchParams, lessonDetails }) {
  const [progress, attendance, recording] = await lessonDetails
  if (progress.error) throw new Error('Lesson could not load')
  const query = await searchParams
  const startsAt = record.session_starts_at && Date.parse(record.session_starts_at)
  const upcoming = startsAt && startsAt > Date.now()
  const completedAt = progress.data?.completed_at
  const completed = completedAt && (!startsAt || Date.parse(completedAt) >= startsAt)
  const preview = drivePreview(recording.data)
  return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard">My learning</Link> <span aria-hidden="true"> / </span> <Link href={`/courses/${course}`}>Course</Link></p>
    {record.module_title && <p className="subject">{record.module_title}</p>}
    <h1>{record.title}</h1>
    <article className="panel">
      {record.body && <div className="lesson-content"><Markdown skipHtml components={{
        img: ({ node, ...props }) => <img {...props} loading="lazy" referrerPolicy="no-referrer" />,
      }}>{record.body}</Markdown></div>}
      {record.session_starts_at && <p>Session <time dateTime={record.session_starts_at}>{dateTimeInIndia(record.session_starts_at)} IST</time></p>}
      {preview && <iframe className="lesson-video" src={preview} title={`Recording for ${record.title}`} loading="lazy"
        referrerPolicy="no-referrer" allowFullScreen />}
      <div className="account-links">
        {recording.data && <a href={recording.data}>Open recording in Google Drive</a>}
        {record.meet_url && <a href={record.meet_url}>Join on Google Meet</a>}
        {record.has_handout && <a href={`/courses/${course}/lessons/${lesson}/handout`}>Download the PDF</a>}
      </div>
      {query.progress === 'error' && <p className="notice" role="status">Progress could not be saved. Please try again.</p>}
      {attendance.data && (!startsAt || Date.parse(attendance.data.marked_at) >= startsAt) &&
        <p>Google Meet attendance: {attendance.data.present ? 'Present' : 'Absent'}</p>}
      {upcoming || query.progress === 'early' ? <p role="status">You can mark this lesson complete after the session starts.</p>
        : completed ? <p role="status">Lesson completed</p>
        : <form className="lesson-action" action={openLesson.bind(null, course, lesson, true)}>
          <button className="button">Mark complete</button>
        </form>}
    </article>
  </main>
}
