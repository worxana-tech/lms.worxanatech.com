import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { AttendanceForm, CourseCommerceForm, CourseForm, GrantForm, HandoutForm, LessonForm, SpecialLessonCommerceForm, StudioNotice } from '../forms'
import { changeLesson, saveCourseTax } from '../actions'

export default async function EditCourse({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status } = await searchParams
  const [record, lessons, recordings] = await Promise.all([
    client.from('courses').select('*').eq('id', course).maybeSingle(),
    client.from('lessons').select('id,title,module_title,position,body,meet_url,published,has_handout,drive_restricted,session_starts_at,session_ends_at,archived_at,is_special,special_price_paise,special_access_days')
      .eq('course_id', course).order('position').order('id'),
    client.rpc('staff_lesson_recordings', { course }),
  ])
  if (record.error || lessons.error || recordings.error) throw new Error('Course editor could not load')
  if (!record.data) notFound()
  const lastPosition = lessons.data.at(-1)?.position ?? 0
  const recordingByLesson = new Map(recordings.data.map(item => [item.lesson_id, item.drive_url]))
  return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard/courses">All courses</Link></p>
    <h1>{record.data.title}</h1>
    <p className="account-links"><Link href={`/dashboard/courses/${course}/quiz`}>Manage assessment</Link>
      <Link href={`/dashboard/learners?course=${course}`}>Learner roster and attendance</Link></p>
    <StudioNotice status={status} />
    <div className="editor-grid">
      <section className="panel editor-panel"><h2>Course details</h2><CourseForm course={record.data} /></section>
      {role === 'super_admin' && <section className="panel editor-panel"><h2>Pricing and access period</h2>
        <CourseCommerceForm course={record.data} />
        {record.data.price_paise && <form className="subsection" action={saveCourseTax.bind(null, course)}>
          <label>Approved checkout tax rate (%)<input name="taxRate" type="number" min={0} max={100} step="0.01" required
            defaultValue={record.data.tax_basis_points / 100} /></label>
          <button className="button">Save tax rate</button>
        </form>}
      </section>}
      {role === 'super_admin' && <section className="panel editor-panel">
        <h2>Grant course access</h2><GrantForm course={course} />
      </section>}
      <section className="panel editor-panel">
        <h2>Lessons</h2>
        {lessons.data.map(lesson => <details key={lesson.id}>
          <summary>{lesson.position}. {lesson.title} ({lesson.archived_at ? 'Archived' : lesson.published ? 'Published' : 'Draft'})</summary>
          <p><Link href={`/dashboard/courses/${course}/history/${lesson.id}`}>Lesson revision history</Link></p>
          {lesson.archived_at ? <form action={changeLesson.bind(null, course, lesson.id, 'restore')}>
            <button className="button">Restore as draft</button>
          </form> : <>
          <LessonForm course={course} lesson={{ ...lesson, drive_url: recordingByLesson.get(lesson.id) }} />
          {lesson.is_special && role === 'super_admin' && <SpecialLessonCommerceForm course={course} lesson={lesson} />}
          <HandoutForm course={course} lesson={lesson} />
          {lesson.meet_url && <>
            <AttendanceForm course={course} lesson={lesson.id} />
            <p><Link href={`/dashboard/courses/${course}/attendance/${lesson.id}`}>View attendance register</Link></p>
          </>}
          <form className="subsection" action={changeLesson.bind(null, course, lesson.id, 'archive')}>
            <button className="button">Archive lesson</button>
          </form>
          {!lesson.published && !lesson.has_handout && <details><summary>Delete unused draft</summary>
            <form action={changeLesson.bind(null, course, lesson.id, 'delete')}>
              <label className="inline-check"><input name="confirm" type="checkbox" required /> Permanently delete this unused lesson draft</label>
              <button className="button">Delete draft</button>
            </form>
          </details>}
          </>}
        </details>)}
        <details open={lessons.data.length === 0}>
          <summary>Add a lesson</summary>
          <LessonForm course={course} position={Math.min(lastPosition + 1, 9999)} />
        </details>
      </section>
    </div>
  </main>
}
