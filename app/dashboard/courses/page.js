import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { CourseForm, StudioNotice } from './forms'

export default async function CourseStudio({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status, search: input } = await searchParams
  const search = typeof input === 'string' ? input.trim().slice(0, 150) : ''
  let results = client.from('courses').select('id,title,status').order('title').order('id')
  if (search) results = results.ilike('title', `%${search.replace(/[\\%_]/g, '\\$&')}%`)
  const { data: courses, error } = await results
  return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard">My account</Link></p>
    <h1>Manage courses</h1>
    <form className="panel staff-filter" action="/dashboard/courses">
      <label>Search by course title<input type="search" name="search" maxLength={150} defaultValue={search} /></label>
      <button className="button">Search courses</button>
    </form>
    <StudioNotice status={status} />
    {error ? <p className="notice">Courses could not be loaded.</p>
      : courses.length > 0 ? <ul className="admin-course-list">{courses.map(course =>
        <li key={course.id}><Link href={`/dashboard/courses/${course.id}`}>{course.title}</Link>
          <p className="course-state" data-state={course.status}>{course.status}</p></li>
      )}</ul> : <p className="notice">No matching courses.</p>}
    <section className="panel editor-panel">
      <h2>Create a course</h2>
      <CourseForm />
    </section>
  </main>
}
