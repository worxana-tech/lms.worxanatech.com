import Form from 'next/form'
import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { CourseForm, StudioNotice } from './forms'

export default async function CourseStudio({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status, view, search: input } = await searchParams
  if (view === 'create') return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard/courses">All courses</Link></p>
    <h1>Create course</h1>
    <StudioNotice status={status} />
    <section className="panel editor-panel" aria-label="Course details"><CourseForm /></section>
  </main>

  const search = typeof input === 'string' ? input.trim().slice(0, 150) : ''
  let results = client.from('courses').select('id,title,status').order('title').order('id')
  if (search) results = results.ilike('title', '%' + search.replace(/[\\%_]/g, '\\$&') + '%')
  const { data: courses, error } = await results
  const create = '/dashboard/courses?view=create'
  const hasCourses = courses?.length > 0
  return <main id="main" className="shell">
    <div className="course-list-header">
      <h1>Manage courses</h1>
      {(hasCourses || search) && <Link className="button" href={create}>Create course</Link>}
    </div>
    {(hasCourses || search) && <Form prefetch={false} className="panel staff-filter" action="/dashboard/courses">
      <label>Search by course title<input type="search" name="search" maxLength={150} defaultValue={search} /></label>
      <button className="button">Search courses</button>
      {search && <Link href="/dashboard/courses">Clear search</Link>}
    </Form>}
    <StudioNotice status={status} />
    {error ? <p className="notice">Courses could not be loaded.</p>
      : hasCourses ? <ul className="admin-course-list">{courses.map(course =>
        <li key={course.id}><Link href={'/dashboard/courses/' + course.id}>{course.title}</Link>
          <p className="course-state" data-state={course.status}>{course.status}</p></li>
      )}</ul> : <section className="panel dashboard-card">
        <h2>{search ? 'No matching courses' : 'No courses yet'}</h2>
        {!search && <div className="dashboard-empty"><p>Create a course to start adding lessons and assessments.</p>
          <Link className="button" href={create}>Create your first course</Link></div>}
      </section>}
  </main>
}
