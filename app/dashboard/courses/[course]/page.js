import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../lib/dates'
import { CourseCommerceForm, CourseForm, GrantForm, HandoutForm, LessonForm, SpecialLessonCommerceForm, StudioNotice } from '../forms'
import { changeLesson, saveCourseTax } from '../actions'
import { CourseEditorHeader } from './editor-header'
import { courseEditorUrl } from '../editor-links'
import { CertificateSettings } from './certificate-settings'
import { ScheduleSettings } from './schedule-settings'
import { scheduleChecklist } from '../schedule-rules'

const lessonFields = 'id,title,module_title,position,published,archived_at,is_special,release_at,release_after_days'

export default async function EditCourse({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const query = await searchParams
  const view = ['settings', 'schedule', 'certificate', 'attendance', 'access'].includes(query.view) ? query.view : 'lessons'
  if (view === 'access' && role !== 'super_admin') notFound()
  const { data: record, error } = await client.from('courses')
    .select(['settings', 'schedule', 'certificate', 'access'].includes(view) ? '*' : 'id,title,status')
    .eq('id', course).maybeSingle()
  if (error) throw new Error('Course editor could not load')
  if (!record) notFound()

  return <main id="main" className="shell workspace-page">
    <CourseEditorHeader course={course} title={record.title} role={role} active={view} status={record.status} />
    {!['certificate', 'schedule'].includes(view) && <StudioNotice status={query.status} />}
    {view === 'settings' && <CourseSettings client={client} course={record} />}
    {view === 'schedule' && <ScheduleSettings course={record} status={query.status} />}
    {view === 'certificate' && <CertificateView client={client} course={record} status={query.status} />}
    {view === 'access' && <AccessSettings course={record} />}
    {view === 'attendance' && <Attendance client={client} course={course} />}
    {view === 'lessons' && <Lessons client={client} course={course} role={role} selected={query.lesson} />}
  </main>
}

async function CourseSettings({ client, course }) {
  const scheduleLabels = new Set([...scheduleChecklist({}).map(item => item.label), 'Access end date has passed'])
  const { data: issues } = await client.rpc('course_setup_issues', { course: course.id })
  return <section className="panel editor-panel"><h2>Course settings</h2>
    {issues?.length > 0 && <div className="notice setup-issues" role="status">
      <p><strong>Before this course can be published, choose:</strong></p>
      <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      <p className="setup-links">
        {issues.some(issue => scheduleLabels.has(issue)) && <Link href={courseEditorUrl(course.id, { view: 'schedule' })}>Open schedule</Link>}
        {issues.some(issue => !scheduleLabels.has(issue)) && <Link href={courseEditorUrl(course.id, { view: 'certificate' })}>Open certificate settings</Link>}
      </p>
    </div>}
    <CourseForm course={course} />
  </section>
}

async function CertificateView({ client, course, status }) {
  const [signature, pending] = await Promise.all([
    course.certificate_signature_path
      ? client.storage.from('certificate-media').createSignedUrl(course.certificate_signature_path, 3600)
      : Promise.resolve({ data: null }),
    client.from('certificate_requests').select('id', { count: 'exact', head: true }).eq('course_id', course.id).eq('status', 'pending'),
  ])
  return <CertificateSettings course={course} signatureUrl={signature.data?.signedUrl ?? null} pending={pending.count ?? 0} status={status} />
}

function AccessSettings({ course }) {
  return <div className="editor-grid">
    <section className="panel editor-panel"><h2>Pricing</h2>
      <CourseCommerceForm course={course} />
      {course.price_paise > 0 && <form className="subsection" action={saveCourseTax.bind(null, course.id)}>
        <label>Approved checkout tax rate (%)<input name="taxRate" type="number" min={0} max={100} step="0.01" required
          defaultValue={course.tax_basis_points / 100} /></label>
        <button className="button">Save tax rate</button>
      </form>}
    </section>
    <section className="panel editor-panel"><h2>Grant course access</h2><GrantForm course={course.id} /></section>
  </div>
}

async function Lessons({ client, course, role, selected }) {
  const { data: rules } = await client.from('courses').select('lesson_release').eq('id', course).maybeSingle()
  const release = rules?.lesson_release ?? null
  if (selected === 'new') {
    const { data, error } = await client.from('lessons').select('position').eq('course_id', course)
      .order('position', { ascending: false }).limit(1)
    if (error) throw new Error('The lesson order could not be loaded')
    return <section className="panel editor-panel">
      <div className="editor-heading"><h2>Add lesson</h2><Link href={courseEditorUrl(course)}>All lessons</Link></div>
      <LessonForm course={course} release={release} position={Math.min((data[0]?.position ?? 0) + 1, 9999)} />
    </section>
  }
  if (isRecordId(selected)) return <LessonEditor client={client} course={course} lessonId={selected} role={role} release={release} />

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
            {!lesson.is_special && release === 'days' && lesson.release_after_days ? ` · Opens on day ${lesson.release_after_days}` : ''}</p></div>
        <span className="course-state" data-state={status.toLowerCase()}>{status}</span>
      </li>
    })}</ul> : <p className="hint">Add your first lesson to start building this course.</p>}
  </section>
}

async function LessonEditor({ client, course, lessonId, role, release }) {
  const { data: lesson, error } = await client.from('lessons')
    .select(lessonFields + ',body,meet_url,has_handout,drive_restricted,session_starts_at,session_ends_at,special_price_paise,special_access_days')
    .eq('course_id', course).eq('id', lessonId).maybeSingle()
  if (error) throw new Error('The lesson could not be loaded')
  if (!lesson) notFound()
  let recording
  if (!lesson.archived_at) {
    const result = await client.rpc('staff_lesson_recordings', { course }).eq('lesson_id', lessonId).maybeSingle()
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
      <LessonForm course={course} release={release} lesson={{ ...lesson, drive_url: recording }} />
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

async function Attendance({ client, course }) {
  const { data, error } = await client.from('lessons').select('id,title,session_starts_at')
    .eq('course_id', course).not('meet_url', 'is', null).is('archived_at', null).order('position').order('id')
  if (error) throw new Error('Attendance sessions could not be loaded')
  return <section className="panel editor-panel">
    <div className="editor-heading"><h2>Attendance</h2><Link href={'/dashboard/learners?course=' + course}>View learner roster</Link></div>
    {data.length ? <ul className="dashboard-list editor-records">{data.map(session => <li key={session.id}>
      <div><Link prefetch={false} href={courseEditorUrl(course) + '/attendance/' + session.id}>{session.title}</Link>
        <p>{session.session_starts_at ? dateTimeInIndia(session.session_starts_at) + ' IST' : 'Session time pending'}</p></div>
    </li>)}</ul> : <p className="hint">Add a Google Meet link to a lesson to open its attendance register.</p>}
  </section>
}
