import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { AttendanceForm, CourseForm, GrantForm, HandoutForm, LessonForm, StudioNotice } from '../forms'

export default async function EditCourse({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status } = await searchParams
  const [record, lessons] = await Promise.all([
    client.from('courses').select('*').eq('id', course).maybeSingle(),
    client.from('lessons').select('*').eq('course_id', course).order('position').order('id'),
  ])
  if (record.error || lessons.error) throw new Error('Course editor could not load')
  if (!record.data) notFound()
  const lastPosition = lessons.data.at(-1)?.position ?? 0
  return <main id="main" className="shell">
    <p><Link href="/dashboard/courses">All courses</Link></p>
    <h1>{record.data.title}</h1>
    <p><Link href={`/dashboard/courses/${course}/quiz`}>Manage assessment</Link></p>
    <p><Link href={`/dashboard/learners?course=${course}`}>Learner roster and attendance</Link></p>
    <StudioNotice status={status} />
    <div className="editor-grid">
      <section className="panel editor-panel"><h2>Course details</h2><CourseForm course={record.data} /></section>
      {(role === 'super_admin' || record.data.price_paise == null) && <section className="panel editor-panel">
        <h2>Grant course access</h2><GrantForm course={course} />
      </section>}
      <section className="panel editor-panel">
        <h2>Lessons</h2>
        {lessons.data.map(lesson => <details key={lesson.id}>
          <summary>{lesson.position}. {lesson.title} ({lesson.published ? 'Published' : 'Draft'})</summary>
          <LessonForm course={course} lesson={lesson} />
          <HandoutForm course={course} lesson={lesson} />
          {lesson.meet_url && <>
            <AttendanceForm course={course} lesson={lesson.id} />
            <p><Link href={`/dashboard/courses/${course}/attendance/${lesson.id}`}>View attendance register</Link></p>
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
