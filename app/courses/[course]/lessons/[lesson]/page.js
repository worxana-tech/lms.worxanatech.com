import { Suspense, cache } from 'react'
import { PageLoading } from '../../../../page-loading'
import Link from 'next/link'
import Markdown from 'react-markdown'
import { notFound } from 'next/navigation'
import { getAccountSession, isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { openLesson } from '../../actions'
import { dateTimeInIndia } from '../../../../../lib/dates'
import { Icon } from '../../../../icons'
import { ProgressRing } from '../../../../dashboard/learner-widgets'
import { LessonBar } from './lesson-bar'
import { LessonListButton } from './lesson-list'
import { joinState, recordingUntil } from '../../../../../lib/live-session'
import { RefreshAt } from '../../../../refresh-at'
import { dateInIndia, whenInIndia } from '../../../../../lib/dates'

function drivePreview(link) {
  if (!link) return null
  const url = new URL(link)
  if (url.origin !== 'https://drive.google.com') return null
  const file = url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1]
    ?? (['/open', '/uc'].includes(url.pathname) ? url.searchParams.get('id') : null)
  return file && /^[\w-]+$/.test(file) ? `https://drive.google.com/file/d/${file}/preview` : null
}

function lessonBody(body, title) {
  const lines = body.trimStart().split(/\r?\n/)
  if (lines[0].replace(/^#{1,6}\s+/, '').trim().toLowerCase() === title.trim().toLowerCase()) lines.shift()
  return lines.join('\n')
}

// The lesson and whether this person may open it, read once for the title and the page.
const lessonEntry = cache(async (course, lesson) => {
  const { client } = await getAccountSession()
  return Promise.all([
    client.from('lessons').select('title,module_title,body,meet_url,has_handout,session_starts_at,session_ends_at')
      .eq('course_id', course).eq('id', lesson).eq('published', true).maybeSingle(),
    client.rpc('has_course_access', { course }),
  ])
})

export async function generateMetadata({ params }) {
  const { course, lesson } = await params
  const { user } = await getAccountSession()
  if (!user || !isRecordId(course) || !isRecordId(lesson)) return { title: 'Lesson' }
  const [entry, enrolment] = await lessonEntry(course, lesson)
  if (!entry.error && !entry.data) return { title: 'Page not found' }
  return { title: (enrolment.data && entry.data?.title) || 'Lesson' }
}

export default async function LessonPage({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client, user } = await requireLearnerSession()
  const lessonDetails = Promise.all([
    client.from('lesson_progress').select('completed_at').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.from('course_attendance').select('marked_at,present').eq('lesson_id', lesson).eq('learner_id', user.id).maybeSingle(),
    client.rpc('read_lesson_recording', { course, lesson }),
    client.rpc('learner_lesson_outline', { course }),
    client.from('lesson_progress').select('lesson_id,completed_at').eq('course_id', course).eq('learner_id', user.id),
    client.from('courses').select('title,join_window_minutes,recording_access,recording_days').eq('id', course).maybeSingle(),
  ])
  const [entry, enrolment] = await lessonEntry(course, lesson)
  if (entry.error || enrolment.error) throw new Error('Lesson could not load')
  if (!entry.data) notFound()
  // After access ends, a course may keep its lessons readable. Everything else on the page goes.
  let readOnlyUntil = null
  if (!enrolment.data) {
    const [readable, ended] = await Promise.all([
      client.rpc('has_lesson_read_access', { course, lesson }),
      client.from('course_enrolments').select('expires_at').eq('course_id', course).eq('learner_id', user.id).maybeSingle(),
    ])
    if (!readable.data) notFound()
    readOnlyUntil = ended.data?.expires_at ?? null
  }
  return <Suspense fallback={<PageLoading label="Opening lesson…" />}>
    <LessonContent course={course} lesson={lesson} record={entry.data} searchParams={searchParams} lessonDetails={lessonDetails}
      readOnly={!enrolment.data} readOnlyUntil={readOnlyUntil} />
  </Suspense>
}

function OutlineRow({ course, item, current, done }) {
  const closed = item.locked || Boolean(item.held)
  const state = closed ? 'locked' : item.id === current ? 'current' : done ? 'done' : undefined
  const icon = closed ? 'lock' : done ? 'check' : item.session_starts_at ? 'video' : 'play'
  return <li data-state={state} title={item.held === 'order' ? 'Finish the previous lesson first'
    : item.held && item.available_at ? `Opens ${dateTimeInIndia(item.available_at)} IST` : undefined}>
    {closed || item.id === current ? <div className="outline-row" aria-current={item.id === current ? 'page' : undefined}>
      <span className="outline-dot" aria-hidden="true"><Icon name={icon} /></span><span className="outline-title">{item.title}</span>
    </div> : <form action={openLesson.bind(null, course, item.id, false)}>
      <button className="outline-row"><span className="outline-dot" aria-hidden="true"><Icon name={icon} /></span>
        <span className="outline-title">{item.title}</span></button>
    </form>}
  </li>
}

async function LessonContent({ course, lesson, record, searchParams, lessonDetails, readOnly, readOnlyUntil }) {
  const [progress, attendance, recording, outline, courseProgress, courseRecord] = await lessonDetails
  if (progress.error) throw new Error('Lesson could not load')
  const query = await searchParams
  const startsAt = record.session_starts_at && Date.parse(record.session_starts_at)
  const upcoming = startsAt && startsAt > Date.now()
  const completedAt = progress.data?.completed_at
  const completed = completedAt && (!startsAt || Date.parse(completedAt) >= startsAt)
  const preview = drivePreview(recording.data)
  const items = outline.data ?? []
  const finishedAt = new Map((courseProgress.data ?? []).map(row => [row.lesson_id, row.completed_at]))
  const isDone = item => {
    const at = finishedAt.get(item.id)
    return Boolean(at) && (!item.session_starts_at || Date.parse(at) >= Date.parse(item.session_starts_at))
  }
  const index = items.findIndex(item => item.id === lesson)
  const open = item => item && !item.locked && !item.held
  const previous = index > 0 ? items.slice(0, index).reverse().find(open) : null
  const following = index >= 0 ? items.slice(index + 1).find(open) : null
  const regular = items.filter(item => !item.is_special)
  const doneCount = regular.filter(item => item.id === lesson && completed ? true : isDone(item)).length
  const courseTitle = courseRecord.data?.title ?? 'Course'
  const live = record.meet_url && !readOnly ? joinState({ startsAt: record.session_starts_at, endsAt: record.session_ends_at,
    windowMinutes: courseRecord.data?.join_window_minutes ?? null }) : null
  const recordingEnds = recording.data ? recordingUntil({ startsAt: record.session_starts_at, endsAt: record.session_ends_at }, courseRecord.data) : null
  const modules = []
  for (const item of items) {
    const key = item.module_title || ''
    if (!modules.length || modules.at(-1).title !== key) modules.push({ title: key, items: [] })
    modules.at(-1).items.push(item)
  }
  const lessonList = modules.map((group, groupIndex) => <div key={groupIndex} className="outline-group">
    {group.title && <p className="outline-module">{group.title}</p>}
    <ol>{group.items.map(item => <OutlineRow key={item.id} course={course} item={item} current={lesson}
      done={item.id === lesson ? Boolean(completed) : isDone(item)} />)}</ol>
  </div>)
  return <main id="main" className="shell lesson-layout">
    <nav className="lesson-trail" aria-label="Breadcrumb"><Link href="/dashboard/learning">My courses</Link> › <Link href={`/courses/${course}`}>{courseTitle}</Link> › Lesson</nav>
    <article className="lesson-main">
      {index >= 0 && <LessonListButton key={lesson} label={`Lesson ${index + 1} of ${items.length}`}>{lessonList}</LessonListButton>}
      {preview && <div className="lesson-player"><iframe className="lesson-video" src={preview} title={`Recording for ${record.title}`}
        referrerPolicy="no-referrer" allowFullScreen /></div>}
      <header className="lesson-head">
        {record.module_title && <p className="subject">{record.module_title}</p>}
        <h1>{record.title}</h1>
        {record.session_starts_at && <p className="lesson-when"><Icon name="calendar" />Live session ·{' '}
          <time dateTime={record.session_starts_at}>{dateTimeInIndia(record.session_starts_at)} IST</time></p>}
      </header>
      {readOnly && <p className="notice read-only-notice"><Icon name="book" /><span>
        {readOnlyUntil ? `Your access ended on ${dateInIndia(readOnlyUntil)}. ` : 'Your access has ended. '}
        This lesson stays readable; live classes, recordings and progress have ended.</span></p>}
      {(live || recording.data || record.has_handout) && <div className="lesson-resources">
        {live?.state === 'open' && <a className="resource-chip resource-live" href={record.meet_url} target="_blank" rel="noopener noreferrer"><Icon name="video" />Join on Google Meet</a>}
        {live?.state === 'early' && <span className="resource-chip resource-waiting"><Icon name="clock" />Join opens {whenInIndia(live.opensAt)} IST
          <RefreshAt at={live.opensAt} /></span>}
        {live?.state === 'open' && live.closesAt && <RefreshAt at={live.closesAt} />}
        {live?.state === 'ended' && <span className="resource-chip resource-waiting"><Icon name="check" />This class has ended</span>}
        {recording.data && <a className="resource-chip" href={recording.data} target="_blank" rel="noopener noreferrer"><Icon name="play" />Open recording in Google Drive</a>}
        {recordingEnds && <span className="resource-note">Recording available until {dateTimeInIndia(new Date(recordingEnds).toISOString())} IST</span>}
        {record.has_handout && <a className="resource-chip" href={`/courses/${course}/lessons/${lesson}/handout`}><Icon name="download" />Download the PDF</a>}
      </div>}
      {query.progress === 'error' && <p className="notice" role="status">Progress could not be saved. Please try again.</p>}
      {attendance.data && (!startsAt || Date.parse(attendance.data.marked_at) >= startsAt) &&
        <p className="notice">Google Meet attendance: {attendance.data.present ? 'Present' : 'Absent'}</p>}
      {record.body && <div className="panel lesson-content"><Markdown skipHtml components={{
        img: ({ node, ...props }) => <img {...props} loading="lazy" referrerPolicy="no-referrer" />,
      }}>{lessonBody(record.body, record.title)}</Markdown></div>}
      {previous && <nav className="lesson-pager" aria-label="Lesson navigation">
        <form action={openLesson.bind(null, course, previous.id, false)}>
          <button className="pager-link"><Icon name="chevronLeft" /><span><small>Previous</small>{previous.title}</span></button>
        </form>
      </nav>}
      {(!readOnly || following) && <LessonBar readOnly={readOnly} completed={Boolean(completed)} completeAction={openLesson.bind(null, course, lesson, true)}
        blocked={upcoming || query.progress === 'early' ? 'You can mark this lesson complete after the session starts.' : null}
        nextAction={following ? openLesson.bind(null, course, following.id, false) : null} nextTitle={following?.title}
        progressLabel={regular.length ? `${doneCount} of ${regular.length} done` : null} />}
    </article>
    {items.length > 0 && <aside className="lesson-outline" aria-label="Lessons in this course">
      <div className="lesson-outline-card">
        <div className="lesson-outline-head">
          <ProgressRing value={doneCount} max={regular.length || 1} size={48} stroke={5} label={`${doneCount} of ${regular.length} lessons complete`} />
          <div><p className="buy-label">Course</p><p className="lesson-outline-title">{courseTitle}</p></div>
        </div>
        <div className="lesson-outline-list">{lessonList}</div>
      </div>
    </aside>}
  </main>
}
