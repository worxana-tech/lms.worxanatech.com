import { CoursePicture } from '../../course-picture'
import { formatInr } from '../../../lib/money'
import { shortDate } from '../../../lib/dates'
import { PageHeading, EmptyState } from '../heading'
import Form from 'next/form'
import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { courseStates } from '../../../lib/course-state'
import { pageNumber, paginationLink } from '../../../lib/paging'
import { Paging } from '../paging'
import { CourseLink, SetupWizard } from './setup-wizard'
import { saveCourseStep } from './actions'
import { StudioNotice } from './forms'

const PAGE = 20
const path = '/dashboard/courses'
const create = path + '?view=create'
const counted = (number, word) => `${number ?? '–'} ${number === 1 ? word : word + 's'}`

export async function generateMetadata({ searchParams }) {
  return { title: (await searchParams).view === 'create' ? 'Create course' : 'Courses' }
}

function StateLinks({ list, state, search }) {
  return list.map(value => <Link key={value} prefetch={false} href={paginationLink(path, { state: value, search }, 1)}
    aria-current={state === value ? 'page' : undefined}>{courseStates[value] ?? 'All'}</Link>)
}

export default async function CourseStudio({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  const { status, view, search: input, state: stateInput, page: pageInput } = await searchParams
  if (view === 'create') return <main id="main" className="shell">
    <PageHeading section="Courses" title="Create course" description="Add a course to your teaching workspace." />
    <StudioNotice status={status} />
    <SetupWizard guided meta={{ kind: "course", finance: role === "super_admin", batchCount: 0 }} action={saveCourseStep} />
  </main>

  const search = typeof input === 'string' ? input.trim().slice(0, 150) : ''
  const state = Object.hasOwn(courseStates, stateInput) ? stateInput : ''
  const page = pageNumber(pageInput)
  const offset = (page - 1) * PAGE
  let results = client.from('courses').select('id,title,status,thumbnail_url,category,price_paise,free_enrolment', { count: 'exact' })
  if (state) results = results.eq('status', state)
  if (search) results = results.ilike('title', '%' + search.replace(/[\\%_]/g, '\\$&') + '%')
  const [{ data, count, error }, stats] = await Promise.all([
    results.order('title').order('id').range(offset, offset + PAGE - 1), client.rpc('workspace_course_stats'),
  ])
  // An old link to a page that no longer exists is an empty page, not a failure.
  const failed = error && error.code !== 'PGRST103'
  const courses = data ?? []
  const counts = new Map(stats.data?.map(row => [row.course_id, row]))
  const filters = { state, search }
  const none = !failed && !courses.length && !search && !state && page === 1
  return <main id="main" className="shell">
    <PageHeading title="Manage courses">
      {!none && <Link className="button" href={create}>Create course</Link>}
    </PageHeading>
    <StudioNotice status={status} />
    {!none && <div className="course-filters">
      <nav className="quiz-tabs" aria-label="Course state">
        <StateLinks list={['', 'published', 'draft']} state={state} search={search} />
        <details className="course-more" open={state === 'unpublished' || state === 'archived'}><summary>More</summary>
          <StateLinks list={['unpublished', 'archived']} state={state} search={search} />
        </details>
      </nav>
      <Form prefetch={false} className="course-search" action={path}>
        {state && <input type="hidden" name="state" value={state} />}
        <label><span className="visually-hidden">Search by course title</span><input placeholder="Search courses" type="search" name="search" maxLength={150} defaultValue={search} key={search} /></label>
        {search && <Link href={paginationLink(path, { state }, 1)}>Clear search</Link>}
      </Form>
    </div>}
    {failed ? <p className="notice" role="alert">Courses could not be loaded. Try again in a moment.</p>
      : courses.length ? <>
        <p className="hint course-total" role="status">{count} {count === 1 ? 'course' : 'courses'}{count > PAGE && ` · showing ${offset + 1} to ${offset + courses.length}`}</p>
        <ul className="studio-list">{courses.map(course => {
          const facts = counts.get(course.id)
          return <li className="panel" key={course.id}>
            <div className="studio-art"><CoursePicture title={course.title} category={course.category} src={course.thumbnail_url} /></div>
            <div><CourseLink id={course.id} status={course.status}>{course.title}</CourseLink>
              <p className="hint">{[
                counted(facts?.learner_count, 'learner'), counted(facts?.lesson_count, 'lesson'),
                role === 'super_admin' && (course.price_paise ? formatInr(course.price_paise).replace(/\.00$/, '') : course.free_enrolment ? 'Free' : 'No price'),
                facts?.edited_at && 'Edited ' + shortDate(facts.edited_at),
              ].filter(Boolean).join(' · ')}</p></div>
            <span className="course-state" data-state={course.status}>{courseStates[course.status]}</span>
          </li>
        })}</ul>
        <Paging path={path} filters={filters} page={page} hasMore={offset + courses.length < count} />
      </> : none ? <EmptyState icon="book" href={create} action="Create your first course">Create a course to start adding lessons and assessments.</EmptyState>
        : page > 1 ? <EmptyState icon="book" href={paginationLink(path, filters, 1)} action="Back to the first page">There are no courses on this page.</EmptyState>
        : search ? <EmptyState icon="book" href={paginationLink(path, { state }, 1)} action="Clear search">No {state && courseStates[state].toLowerCase() + ' '}course has “{search}” in its title.</EmptyState>
          : <EmptyState icon="book" href={path} action="Show all courses">No {courseStates[state].toLowerCase()} courses.</EmptyState>}
  </main>
}
