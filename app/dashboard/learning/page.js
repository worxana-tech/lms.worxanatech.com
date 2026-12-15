import { PageHeading } from '../heading'
import { platformSettings } from '../../../lib/platform-settings'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireLearnerSession } from '../../../lib/course-access'
import { Icon } from '../../icons'
import { CourseTiles, EmptyLearning } from '../learner-widgets'
import { suggestions } from '../suggestions'

export async function generateMetadata() {
  const { brand } = await platformSettings()
  return { title: 'My courses | ' + brand.short }
}

export default async function MyCourses() {
  const { client, user, role } = await requireLearnerSession()
  if (role !== 'learner') redirect('/dashboard/courses')
  const [overview, art] = await Promise.all([
    client.rpc('learner_course_overview').order('title').order('course_id'),
    client.from('course_enrolments').select('course_id,courses(thumbnail_url,category)').eq('learner_id', user.id),
  ])
  const courses = overview.data ?? []
  const thumbnails = new Map((art.data ?? []).map(row => [row.course_id, row.courses]))
  const finished = course => course.total_lessons > 0 && course.completed_lessons >= course.total_lessons
  const active = courses.filter(course => !finished(course))
  const done = courses.filter(finished)
  const catalogue = !courses.length && !overview.error ? await suggestions(client) : null
  return <main id="main" className="dashboard-overview my-courses">
    <PageHeading section="Learning" title="My courses" description="Continue a lesson or revisit a completed course.">
      <Link className="button secondary" href="/catalogue"><Icon name="compass" />Browse catalogue</Link>
    </PageHeading>
    {overview.error ? <p className="notice" role="status">Your courses could not be loaded. Refresh the page to try again.</p>
      : !courses.length ? <EmptyLearning suggestions={catalogue?.courses?.slice(0, 3)} />
      : <>
        {active.length > 0 && <section className="dash-section" aria-labelledby="active-title">
          <div className="section-heading"><h2 id="active-title">In progress</h2></div>
          <CourseTiles courses={active} thumbnails={thumbnails} />
        </section>}
        {done.length > 0 && <section className="dash-section" aria-labelledby="done-title">
          <div className="section-heading"><h2 id="done-title">Completed</h2></div>
          <CourseTiles courses={done} thumbnails={thumbnails} />
        </section>}
      </>}
  </main>
}
