import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../lib/dates'
import { SetupWizard } from '../setup-wizard'
import { GrantForm, HandoutForm, LessonForm, SpecialLessonCommerceForm, StudioNotice } from '../forms'
import { changeLesson, saveCourseStep } from '../actions'
import { CourseEditorHeader } from './editor-header'
import { courseEditorUrl } from '../editor-links'
import { Batches } from './batches'
import { SettingsList } from './settings-list'
import { courseTitle, loadCourse } from './course-record'
import { setupState } from './setup-state'
import { courseTopics } from '../setup-fields'
import { TopicForm } from '../topic-form'
import { loadChecklist } from './setup-checklist'

const lessonFields = 'id,title,module_title,position,published,archived_at,is_special,release_at,release_after_days,batch_id'

const VIEWS = { lessons: 'Lessons', classes: 'Classes', settings: 'Settings', price: 'Price', setup: 'Setup' }
// Addresses from before the five tabs, and where each one lives now.
const MOVED = {
  schedule: { view: 'settings', topic: 'lesson-rules' }, certificate: { view: 'settings', topic: 'certificate' },
  notifications: { view: 'settings', topic: 'notifications' }, batches: { view: 'classes' },
  attendance: { view: 'classes', part: 'attendance' }, access: { view: 'price' },
}
const one = value => typeof value === 'string' ? value : undefined
const viewOf = query => Object.hasOwn(VIEWS, one(query.view) ?? '') ? query.view : 'lessons'

export async function generateMetadata({ params, searchParams }) {
  const view = viewOf(await searchParams)
  return courseTitle((await params).course, VIEWS[view])
}

export default async function EditCourse({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const query = await searchParams
  if (['access', 'price'].includes(query.view) && role !== 'super_admin') notFound()
  if (Object.hasOwn(MOVED, one(query.view) ?? ''))
    redirect(courseEditorUrl(course, { ...MOVED[query.view], batch: one(query.batch), status: one(query.status) }))
  const view = viewOf(query)
  const part = query.part === 'attendance' ? 'attendance' : 'batches'
  const [{ data: record, error }, checklist, batchResult] = await Promise.all([
    loadCourse(course), loadChecklist(client, course),
    (view === 'classes' && part === 'batches') || (view === 'settings' && !query.topic) ? null
      : client.from('course_batches').select('id,name').eq('course_id', course).is('archived_at', null).order('starts_on').order('name'),
  ])
  if (error) throw new Error('Course editor could not load')
  if (!record) notFound()
  const batches = batchResult?.data ?? []
  const state = setupState(record, checklist, role)
  const meta = { ...state.meta, batchCount: batches.length }
  const topic = view === 'settings' && courseTopics(state.values, meta).find(item => item.id === query.topic)
  const settings = courseEditorUrl(course, { view: 'settings' })
  if (view === 'settings' && query.topic && !topic) redirect(settings)
  if (view === 'setup' && !state.unfinished && !state.ready) redirect(courseEditorUrl(course, { view: 'settings', status: one(query.status) }))
  const batchPicker = record.enrolment_kind === 'batches' ? batches : null

  return <main id="main" className="shell workspace-page">
    <CourseEditorHeader record={record} role={role} active={view} checklist={checklist} focused={Boolean(topic) || view === 'setup'} />
    {!(view === 'classes' && part === 'batches') && <StudioNotice status={query.status} />}
    {view === 'lessons' && <Lessons release={record.lesson_release} client={client} course={course} role={role} selected={query.lesson} batches={batchPicker} />}
    {view === 'classes' && <>
      <nav className="staff-section-nav editor-parts" aria-label="Classes">
        <Link prefetch={false} href={courseEditorUrl(course, { view: 'classes' })} aria-current={part === 'batches' ? 'page' : undefined}>Batches</Link>
        <Link prefetch={false} href={courseEditorUrl(course, { view: 'classes', part: 'attendance' })} aria-current={part === 'attendance' ? 'page' : undefined}>Attendance</Link>
      </nav>
      {part === 'batches' ? <Batches client={client} course={record} selected={query.batch} status={query.status} />
        : <Attendance client={client} course={course} batches={batches} />}
    </>}
    {view === 'settings' && (topic
      ? <TopicForm key={topic.id} record={record} meta={meta} topic={topic.id} action={saveCourseStep} cancel={settings}
          done={courseEditorUrl(course, { view: 'settings', status: 'saved-' + topic.id })}>
          {topic.id === 'certificate' && <Link href="/dashboard/certificate-requests">Review certificate requests</Link>}
        </TopicForm>
      : <SettingsList client={client} record={record} query={query} state={state} />)}
    {view === 'price' && <>
      <TopicForm record={record} meta={meta} topic="price" action={saveCourseStep} done={courseEditorUrl(course, { view: 'price', status: 'saved-price' })} />
      <section className="panel editor-panel"><h2>Grant course access</h2><GrantForm course={course} batches={batchPicker} /></section>
    </>}
    {view === 'setup' && <SetupWizard record={record} course={course} action={saveCourseStep} meta={meta}
      guided={state.unfinished} reviewOnly={state.ready} />}
  </main>
}

async function Lessons({ client, course, role, selected, batches, release }) {
  if (selected === 'new') {
    const { data, error } = await client.from('lessons').select('position').eq('course_id', course)
      .order('position', { ascending: false }).limit(1)
    if (error) throw new Error('The lesson order could not be loaded')
    return <section className="panel editor-panel">
      <div className="editor-heading"><h2>Add lesson</h2><Link href={courseEditorUrl(course)}>All lessons</Link></div>
      <LessonForm course={course} release={release} batches={batches} position={Math.min((data[0]?.position ?? 0) + 1, 9999)} />
    </section>
  }
  if (isRecordId(selected)) return <LessonEditor client={client} course={course} lessonId={selected} role={role} release={release} batches={batches} />
  const batchNames = new Map((batches ?? []).map(batch => [batch.id, batch.name]))

  const { data, error } = await client.from('lessons').select(lessonFields)
    .eq('course_id', course).order('position').order('id')
  if (error) throw new Error('Lessons could not be loaded')
  return <section className="panel editor-panel">
    <div className="editor-heading">
      <h2>Lessons and materials</h2>
      <Link className="button" href={courseEditorUrl(course, { lesson: 'new' })}>Add lesson</Link>
    </div>
    {data.length ? <ul className="dashboard-list editor-records">{data.map(lesson => {
      const status = lesson.archived_at ? 'Archived' : lesson.published ? 'Published' : 'Draft'
      return <li key={lesson.id}>
        <div><Link prefetch={false} href={courseEditorUrl(course, { lesson: lesson.id })}>{lesson.title}</Link>
          <p>Lesson {lesson.position}{lesson.module_title ? ' · ' + lesson.module_title : ''}{lesson.is_special ? ' · Special lesson' : ''}
            {!lesson.is_special && release === 'date' && lesson.release_at ? ' · Opens ' + dateTimeInIndia(lesson.release_at) + ' IST' : ''}
            {!lesson.is_special && release === 'days' && lesson.release_after_days ? ` · Opens on day ${lesson.release_after_days}` : ''}
            {lesson.batch_id ? ` · Only ${batchNames.get(lesson.batch_id) ?? 'an archived batch'}` : ''}</p></div>
        <span className="course-state" data-state={status.toLowerCase()}>{status}</span>
      </li>
    })}</ul> : <p className="hint">Add your first lesson to start building this course.</p>}
  </section>
}

async function LessonEditor({ client, course, lessonId, role, release, batches }) {
  const [{ data: lesson, error }, result] = await Promise.all([
    client.from('lessons')
    .select(lessonFields + ',body,meet_url,has_handout,drive_restricted,session_starts_at,session_ends_at,special_price_paise,special_access_days')
    .eq('course_id', course).eq('id', lessonId).maybeSingle(),
    client.rpc('staff_lesson_recordings', { course }).eq('lesson_id', lessonId).maybeSingle(),
  ])
  if (error) throw new Error('The lesson could not be loaded')
  if (!lesson) notFound()
  let recording
  if (!lesson.archived_at) {
    if (result.error) throw new Error('The lesson recording could not be loaded')
    recording = result.data?.drive_url
  }
  return <section className="panel editor-panel">
    <div className="editor-heading"><h2>{lesson.title}</h2><Link href={courseEditorUrl(course)}>All lessons</Link></div>
    <p className="editor-related"><Link href={courseEditorUrl(course) + '/history/' + lessonId}>Lesson revision history</Link>
      {lesson.meet_url && !lesson.archived_at && <Link href={courseEditorUrl(course) + '/attendance/' + lessonId}>View attendance register</Link>}
    </p>
    {lesson.archived_at ? <form action={changeLesson.bind(null, course, lessonId, 'restore')}>
      <button className="button">Restore as draft</button>
    </form> : <>
      <LessonForm course={course} release={release} batches={batches} lesson={{ ...lesson, drive_url: recording }} />
      <HandoutForm course={course} lesson={lesson} />
      {lesson.is_special && role === 'super_admin' && <SpecialLessonCommerceForm course={course} lesson={lesson} />}
      <details className="subsection">
        <summary>Archive or delete lesson</summary>
        <form action={changeLesson.bind(null, course, lessonId, 'archive')}>
          <button className="button">Archive lesson</button>
        </form>
        {!lesson.published && !lesson.has_handout && <form className="subsection" action={changeLesson.bind(null, course, lessonId, 'delete')}>
          <label className="inline-check"><input name="confirm" type="checkbox" required /> Permanently delete this unused lesson draft</label>
          <button className="button">Delete draft</button>
        </form>}
      </details>
    </>}
  </section>
}

async function Attendance({ client, course, batches }) {
  const batchNames = new Map(batches.map(batch => [batch.id, batch.name]))
  const { data, error } = await client.from('lessons').select('id,title,session_starts_at,batch_id')
    .eq('course_id', course).not('meet_url', 'is', null).is('archived_at', null).order('position').order('id')
  if (error) throw new Error('Attendance sessions could not be loaded')
  return <section className="panel editor-panel">
    <div className="editor-heading"><h2>Attendance</h2><Link href={'/dashboard/learners?course=' + course}>View learner roster</Link></div>
    {data.length ? <ul className="dashboard-list editor-records">{data.map(session => <li key={session.id}>
      <div><Link prefetch={false} href={courseEditorUrl(course) + '/attendance/' + session.id}>{session.title}</Link>
        <p>{session.session_starts_at ? dateTimeInIndia(session.session_starts_at) + ' IST' : 'Session time pending'}
          {session.batch_id && batchNames.has(session.batch_id) ? ' · ' + batchNames.get(session.batch_id) : ''}</p></div>
    </li>)}</ul> : <p className="hint">Add a Google Meet link to a lesson to open its attendance register.</p>}
  </section>
}
