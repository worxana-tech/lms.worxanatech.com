import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { CourseForm, StudioNotice } from './forms'

export default async function CourseStudio({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status } = await searchParams
  const { data: courses, error } = await client.from('courses').select('id,title,status').order('title').order('id')
  return <main id="main" className="shell">
    <p><Link href="/dashboard">My account</Link></p>
    <h1>Manage courses</h1>
    <StudioNotice status={status} />
    {error ? <p className="notice">Courses could not be loaded.</p>
      : courses.length > 0 && <ul>{courses.map(course =>
        <li key={course.id}><Link href={`/dashboard/courses/${course.id}`}>{course.title}</Link><p>{course.status}</p></li>
      )}</ul>}
    <section className="panel editor-panel">
      <h2>Create a course</h2>
      <CourseForm />
    </section>
  </main>
}
