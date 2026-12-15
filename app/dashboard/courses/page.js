import { CoursePicture } from '../../course-picture'
import { formatInr } from '../../../lib/money'
import { dateInIndia } from '../../../lib/dates'
import { PageHeading, EmptyState } from '../heading'
import Form from 'next/form'
import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { CourseLink, SetupWizard } from './setup-wizard'
import { saveCourseStep } from './actions'
import { StudioNotice } from './forms'

export default async function CourseStudio({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  const { status, view, search: input } = await searchParams
  if (view === 'create') return <main id="main" className="shell">
    <PageHeading section="Teaching" title="Create course" description="Add a course to your teaching workspace." />
    <StudioNotice status={status} />
    <SetupWizard guided meta={{ kind: "course", finance: role === "super_admin", batchCount: 0 }} action={saveCourseStep} />
  </main>

  const search = typeof input === 'string' ? input.trim().slice(0, 150) : ''
  let results = client.from('courses').select('id,title,status,thumbnail_url,category,price_paise,free_enrolment').order('title').order('id')
  if (search) results = results.ilike('title', '%' + search.replace(/[\\%_]/g, '\\$&') + '%')
  const [{ data: courses, error }, stats] = await Promise.all([results, client.rpc('workspace_course_stats')])
  const counts = new Map(stats.data?.map(row => [row.course_id, row]))
  const create = '/dashboard/courses?view=create'
  const hasCourses = courses?.length > 0
  return <main id="main" className="shell">
    <PageHeading section="Teaching" title="Manage courses" description="Edit lessons, assessments and course settings.">
      {(hasCourses || search) && <Link className="button" href={create}>Create course</Link>}
    </PageHeading>
    {(hasCourses || search) && <Form prefetch={false} className="course-search" action="/dashboard/courses">
      <label><span className="visually-hidden">Search by course title</span><input placeholder="Search courses" type="search" name="search" maxLength={150} defaultValue={search} /></label>
      {search && <Link href="/dashboard/courses">Clear search</Link>}
    </Form>}
    <StudioNotice status={status} />
    {error ? <p className="notice">Courses could not be loaded.</p>
      : hasCourses ? <ul className="studio-list">{courses.map(course => {
        const stats = counts.get(course.id)
        return <li className="panel" key={course.id}>
          <div className="studio-art"><CoursePicture title={course.title} category={course.category} src={course.thumbnail_url} /></div>
          <div><CourseLink id={course.id} draft={course.status === 'draft'}>{course.title}</CourseLink>
            <p className="hint">{stats?.lesson_count ?? '–'} {stats?.lesson_count === 1 ? 'lesson' : 'lessons'} · {stats?.learner_count ?? '–'} {stats?.learner_count === 1 ? 'learner' : 'learners'}</p>
            <p className="hint">{stats?.edited_at ? 'Edited ' + dateInIndia(stats.edited_at) : 'Edit date unavailable'}</p></div>
          <div><span className="course-state" data-state={course.status}>{course.status}</span>
            {role === 'super_admin' && <p>{course.price_paise ? formatInr(course.price_paise) : course.free_enrolment ? 'Free' : 'No price'}</p>}</div>
        </li>
      })}</ul> : <EmptyState icon="book" href={search ? '/dashboard/courses' : create} action={search ? 'Clear search' : 'Create your first course'}>
        {search ? 'No matching courses.' : 'Create a course to start adding lessons and assessments.'}
      </EmptyState>}
  </main>
}
