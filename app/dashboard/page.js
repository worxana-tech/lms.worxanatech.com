import { PageHeading } from './heading'
import { platformSettings } from '../../lib/platform-settings'
import { Suspense } from 'react'
import { PageLoading } from '../page-loading'
import Link from 'next/link'
import { getAccountSession, requireLearnerSession } from '../../lib/course-access'
import { dateTimeInIndia } from '../../lib/dates'
import { orderDisplayStatus } from '../../lib/money'
import { nextCourseLesson } from '../../lib/next-lesson'
import { Icon } from '../icons'
import { LessonSubmit, LinkPending } from '../navigation-feedback'
import { openLesson } from '../courses/[course]/actions'
import { suggestions } from './suggestions'
import { CertificateCelebration } from './certificate-celebration'
import { staffWaiting } from '../../lib/staff-waiting'
import { ShareWaiting, WaitingRows } from '../staff-waiting'
import { joinState } from '../../lib/live-session'
import { CourseTiles, EmptyLearning, ProgressRing, SessionCard, greeting } from './learner-widgets'

function LessonAction({ course, lesson, children }) {
  return <form action={openLesson.bind(null, course, lesson, false)}>
    <LessonSubmit arrow>{children}</LessonSubmit>
  </form>
}

const courseHref = id => '/courses/' + id
const lessonHref = session => courseHref(session.course_id) + '/lessons/' + session.id

function SessionList({ sessions, staff = false }) {
  if (sessions.error) return <p className="hint" role="status">Sessions could not be loaded.</p>
  if (!sessions.data?.length) return <p className="hint">No upcoming sessions.</p>
  return <ul className="dashboard-list">{sessions.data.map(session => <li key={session.id}>
    <div>
      <Link href={staff ? '/dashboard/courses/' + session.course_id : lessonHref(session)}>{session.title}</Link>
      <p>{session.course_title} · <time dateTime={session.starts_at}>{dateTimeInIndia(session.starts_at)} IST</time></p>
    </div>
    {session.in_progress && <span className="dashboard-status">Live</span>}
  </li>)}</ul>
}

async function StaffOverview({ client, role }) {
  const [waiting, course, sessions] = await Promise.all([
    staffWaiting(client, role),
    client.from('courses').select('id').in('status', ['published', 'draft']).limit(1),
    client.rpc('dashboard_sessions'),
  ])
  const empty = course.data?.length === 0
  const nothing = waiting.rows.length === 0 && waiting.failed.length === 0
  return <main id="main" className="dashboard-overview staff-home">
    <PageHeading section={role === 'super_admin' ? "Platform administration" : "Course administration"} title="Overview" description="See what is waiting for you and what is coming up.">
      {!empty && <Link className="button" href="/dashboard/courses?view=create">Create course</Link>}
    </PageHeading>
    <section className="panel dash-card" aria-labelledby="waiting-title">
      <h2 id="waiting-title">Waiting for you</h2>
      <ShareWaiting waiting={waiting} />
      {!(empty && nothing) && <WaitingRows waiting={waiting} />}
      {waiting.failed.length > 0 && <p className="hint" role="status">Could not load: {waiting.failed.join(', ')}.{' '}
        <a className="text-action" href="/dashboard">Try again</a></p>}
      {empty && <div className="dashboard-empty">
        <p>Add a course to start building lessons and assessments.</p>
        <Link className="button" href="/dashboard/courses?view=create">Create your first course <Icon name="arrow" /></Link>
      </div>}
    </section>
    <section className="panel dash-card">
      <h2>Upcoming sessions</h2>
      <SessionList sessions={sessions} staff />
    </section>
  </main>
}

async function nextLearningAction(client, user, courses, sessions, orders) {
  const { brand } = await platformSettings()
  const live = sessions.find(session => session.in_progress)
  if (live) return { label: 'Live now', title: live.title, description: live.course_title, href: lessonHref(live), button: 'Open live session' }

  for (const course of courses) {
    if (course.completed_lessons < course.total_lessons) {
      const [outline, activity] = await Promise.all([
        client.rpc('learner_lesson_outline', { course: course.course_id }),
        client.from('lesson_progress').select('lesson_id,completed_at,viewed_at')
          .eq('learner_id', user.id).eq('course_id', course.course_id).order('viewed_at', { ascending: false }).order('lesson_id'),
      ])
      const lesson = !outline.error && !activity.error && nextCourseLesson(outline.data ?? [], activity.data ?? [])
      if (lesson) return {
        label: 'Up next', title: lesson.title, description: course.title,
        course: course.course_id, lesson: lesson.id, button: activity.data?.length ? 'Continue lesson' : 'Start first lesson',
      }
    }
    if (course.quiz_pending) return {
      label: 'Assessment', title: course.title, href: courseHref(course.course_id) + '/quiz', button: 'Take assessment',
    }
  }

  const order = orders.find(item => item.status === 'paid') ?? orders[0]
  if (order) {
    const label = orderDisplayStatus(order)
    const description = label === 'Partially paid'
      ? 'A partial payment has been recorded. Open your order to see the remaining balance.'
      : label === 'Reconciliation required'
        ? brand.short + ' needs to reconcile an excess payment. Open your order for details.'
        : label === 'Paid · awaiting approval'
          ? brand.short + ' has verified your payment. Access follows approval.'
          : 'Check your order for the payment deadline and next step.'
    return { label, title: order.item_title || order.courses?.title || 'Course order', description,
      href: '/dashboard/orders/' + order.id, button: 'View order status' }
  }
  if (courses.length) return {
    label: 'My courses', title: 'You’re up to date', description: 'Open a course to review its lessons and resources.',
    href: '#your-courses', button: 'View my courses',
  }
  return null
}

const shown = 3

async function LearnerDashboard({ client, user }) {
  const [enrolments, certificates, sessions, orders, art] = await Promise.all([
    client.rpc('learner_course_overview').order('title').order('course_id'),
    client.from('course_certificates').select('id,course_title,issued_at,expires_at').eq('learner_id', user.id).order('issued_at', { ascending: false }),
    client.rpc('dashboard_sessions'),
    client.from('course_orders').select('id,item_title,status,paid_at,payment_due_at,amount_paise,received_paise,refunded_paise,cancellation_requested_at,courses(title)')
      .eq('learner_id', user.id).in('status', ['pending', 'paid']).order('status').order('placed_at', { ascending: false }).limit(10),
    client.from('course_enrolments').select('course_id,courses(thumbnail_url,category)').eq('learner_id', user.id),
  ])
  const courses = enrolments.data ?? []
  const upcoming = sessions.data ?? []
  const nextSession = upcoming.find(session => session.in_progress) ?? upcoming[0]
  const [action, meet, catalogue] = await Promise.all([
    nextLearningAction(client, user, courses, upcoming, orders.data ?? []),
    nextSession ? client.from('lessons').select('meet_url,session_starts_at,session_ends_at,courses(join_window_minutes)').eq('id', nextSession.id).maybeSingle() : null,
    !courses.length && !enrolments.error ? suggestions(client) : null,
  ])
  const join = meet?.data?.meet_url ? joinState({ startsAt: meet.data.session_starts_at, endsAt: meet.data.session_ends_at,
    windowMinutes: meet.data.courses?.join_window_minutes ?? null }) : null
  const thumbnails = new Map((art.data ?? []).map(row => [row.course_id, row.courses]))
  const fullName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : ''
  const hello = greeting(fullName)
  const focus = courses.find(course => course.course_id === action?.course) ?? null
  return <main id="main" className="dashboard-overview learner-home">
    <header className="dash-hello">
      <h1>{hello.title}</h1>
      <p className="dash-date">{hello.date}</p>
    </header>
    <CertificateCelebration certificates={certificates.data ?? []} />
    {(action || nextSession || sessions.error || enrolments.error) && <div className={action ? 'dash-grid dash-top' : 'dash-grid'}>
      {action && <section className="panel dash-card next-learning" aria-labelledby="next-learning-title">
        <div className="next-copy">
          {action.label && <p className="dashboard-kicker">{action.label}</p>}
          <h2 id="next-learning-title">{action.title}</h2>
          {action.description && <p>{action.description}</p>}
          {action.lesson ? <LessonAction course={action.course} lesson={action.lesson}>{action.button}</LessonAction>
            : <Link className="button" href={action.href}>{action.button} <Icon name="arrow" /></Link>}
        </div>
        {focus && <ProgressRing value={focus.completed_lessons} max={focus.total_lessons || 1} size={112} stroke={11}
          label={`${focus.title}: ${focus.completed_lessons} of ${focus.total_lessons} lessons complete`} />}
      </section>}
      <SessionCard session={nextSession} meetUrl={join?.state === 'open' ? meet.data.meet_url : null} joinOpensAt={join?.state === 'early' ? join.opensAt : null} error={sessions.error} />
    </div>}
    {enrolments.error ? <p className="notice" role="status">Your courses could not be loaded. <a className="text-action" href="/dashboard">Try again</a></p>
      : courses.length ? <section id="your-courses" className="dash-section" aria-labelledby="courses-title">
        <div className="section-heading">
          <h2 id="courses-title">My courses</h2>
          <Link href="/dashboard/learning">{courses.length > shown ? `See all ${courses.length} courses` : 'See all'}</Link>
        </div>
        <CourseTiles courses={courses.slice(0, shown)} thumbnails={thumbnails} />
      </section>
      : <EmptyLearning suggestions={catalogue?.courses?.slice(0, 3)} secondary={Boolean(action)} />}
  </main>
}

export async function generateMetadata() {
  const { role } = await getAccountSession()
  return { title: role === 'learner' ? 'Home' : 'Overview' }
}

export default async function Dashboard() {
  const { client, user, role } = await requireLearnerSession()
  return <Suspense fallback={<PageLoading label="Loading workspace…" shape={role === 'learner' ? 'dashboard' : 'article'} workspace />}>
    {role === 'learner' ? <LearnerDashboard client={client} user={user} /> : <StaffOverview client={client} role={role} />}
  </Suspense>
}
