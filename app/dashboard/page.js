import { Suspense } from 'react'
import { PageLoading } from '../page-loading'
import Link from 'next/link'
import { requireLearnerSession } from '../../lib/course-access'
import { dateTimeInIndia } from '../../lib/dates'
import { orderDisplayStatus } from '../../lib/money'
import { nextCourseLesson } from '../../lib/next-lesson'
import { Icon } from '../icons'
import { LessonSubmit, LinkPending } from '../navigation-feedback'
import { openLesson } from '../courses/[course]/actions'
import { getCatalogue } from '../catalogue-data'
import { CertificateCelebration } from './certificate-celebration'
import { joinState } from '../../lib/live-session'
import { CertificateGallery, CourseTiles, EmptyLearning, ProgressRing, SessionCard, StatTiles, StreakCard, UpdatesCard,
  activityDays, currentStreak, greeting } from './learner-widgets'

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
  const finance = role === 'super_admin'
  const [published, drafts, waiting, drive, summary, sessions] = await Promise.all([
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'published'),
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    finance && client.from('course_orders').select('id', { count: 'exact', head: true }).eq('status', 'paid'),
    finance && client.rpc('drive_sharing_to_remove').limit(1),
    client.rpc('staff_learning_summary'),
    client.rpc('dashboard_sessions'),
  ])
  const needsReview = waiting?.count > 0 || drive?.data?.length > 0
  const empty = published.count === 0 && drafts.count === 0
  return <main id="main" className="dashboard-overview staff-home">
    <header className="dash-hero">
      <div className="dash-hello">
        <p className="dash-date">{finance ? 'Platform administration' : 'Course administration'}</p>
        <h1>Overview</h1>
      </div>
      <StatTiles stats={[
        { label: 'Published courses', value: published.count ?? '–', icon: 'book', tone: 'violet' },
        { label: 'Draft courses', value: drafts.count ?? '–', icon: 'layers', tone: 'teal' },
        { label: 'Active learners', value: summary.data?.active_learners ?? '–', icon: 'users', tone: 'amber' },
        { label: 'Certificates issued', value: summary.data?.certificates ?? '–', icon: 'award', tone: 'rose' },
      ]} />
    </header>
    <section className="panel dash-card attention-card" aria-labelledby="attention-title">
      <h2 id="attention-title">Needs attention</h2>
      {needsReview && <ul className="dashboard-list">
        {waiting?.count > 0 && <li><div><Link href="/dashboard/orders?status=paid">Payments awaiting access approval</Link>
          <p>{waiting.count} verified {waiting.count === 1 ? 'payment' : 'payments'} to review</p></div><Icon name="arrow" /></li>}
        {drive?.data?.length > 0 && <li><div><Link href="/dashboard/drive-sharing">Review expired Drive access</Link>
          <p>Recordings are ready to be unshared.</p></div><Icon name="arrow" /></li>}
      </ul>}
      {empty ? <div className="dashboard-empty">
        <p>Add a course to start building lessons and assessments.</p>
        <Link className="button" href="/dashboard/courses?view=create">Create your first course <Icon name="arrow" /></Link>
      </div> : !needsReview && <p className="hint">{waiting?.error || drive?.error ? 'Some work queues could not be loaded.' : 'No urgent items in your work queues.'}</p>}
    </section>
    <section className="panel dash-card">
      <h2>Upcoming sessions</h2>
      <SessionList sessions={sessions} staff />
    </section>
  </main>
}

async function nextLearningAction(client, user, courses, sessions, orders) {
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
        ? 'Worxana needs to reconcile an excess payment. Open your order for details.'
        : label === 'Paid · awaiting approval'
          ? 'Worxana has verified your payment. Access follows approval.'
          : 'Check your order for the payment deadline and next step.'
    return { label, title: order.item_title || order.courses?.title || 'Course order', description,
      href: '/dashboard/orders/' + order.id, button: 'View order status' }
  }
  if (courses.length) return {
    label: 'Your courses', title: 'You’re up to date', description: 'Open a course to review its lessons and resources.',
    href: '#your-courses', button: 'View my courses',
  }
  return {
    title: 'Try a ServiceNow case', description: 'Choose how to handle an email outage and get feedback on your decision.',
    href: '/practice/incident-triage', button: 'Try a free case',
  }
}

async function LearnerDashboard({ client, user }) {
  const since = new Date(Date.now() - 148 * 86400000).toISOString()
  const [enrolments, certificates, sessions, orders, activity, updates, art] = await Promise.all([
    client.rpc('learner_course_overview').order('title').order('course_id'),
    client.from('course_certificates').select('id,course_title,issued_at,expires_at').eq('learner_id', user.id).order('issued_at', { ascending: false }),
    client.rpc('dashboard_sessions'),
    client.from('course_orders').select('id,item_title,status,paid_at,payment_due_at,amount_paise,received_paise,refunded_paise,cancellation_requested_at,courses(title)')
      .eq('learner_id', user.id).in('status', ['pending', 'paid']).order('status').order('placed_at', { ascending: false }).limit(10),
    client.from('lesson_progress').select('viewed_at,completed_at').eq('learner_id', user.id).gte('viewed_at', since).limit(2000),
    client.from('learner_notifications').select('id,kind,entity_id,message,created_at').eq('learner_id', user.id)
      .order('created_at', { ascending: false }).order('id').limit(4),
    client.from('course_enrolments').select('course_id,courses(thumbnail_url,category)').eq('learner_id', user.id),
  ])
  const courses = enrolments.data ?? []
  const upcoming = sessions.data ?? []
  const nextSession = upcoming.find(session => session.in_progress) ?? upcoming[0]
  const [action, meet, catalogue] = await Promise.all([
    nextLearningAction(client, user, courses, upcoming, orders.data ?? []),
    nextSession ? client.from('lessons').select('meet_url,session_starts_at,session_ends_at,courses(join_window_minutes)').eq('id', nextSession.id).maybeSingle() : null,
    !courses.length && !enrolments.error ? getCatalogue() : null,
  ])
  const join = meet?.data?.meet_url ? joinState({ startsAt: meet.data.session_starts_at, endsAt: meet.data.session_ends_at,
    windowMinutes: meet.data.courses?.join_window_minutes ?? null }) : null
  const counts = activityDays(activity.data)
  const streak = currentStreak(counts)
  const thumbnails = new Map((art.data ?? []).map(row => [row.course_id, row.courses]))
  const lessonsDone = courses.reduce((sum, course) => sum + Number(course.completed_lessons ?? 0), 0)
  const fullName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : ''
  const hello = greeting(fullName)
  const focus = courses.find(course => course.course_id === action.course) ?? null
  const items = (updates.data ?? []).map(item => ({ ...item, href: notificationHref(item.kind, item.entity_id) }))
  return <main id="main" className="dashboard-overview learner-home">
    <header className="dash-hero">
      <div className="dash-hello">
        <p className="dash-date">{hello.date}</p>
        <h1>{hello.title}</h1>
      </div>
      <StatTiles stats={[
        { label: 'Courses', value: courses.length, icon: 'book', tone: 'violet' },
        { label: 'Lessons done', value: lessonsDone, icon: 'circleCheck', tone: 'teal' },
        { label: 'Certificates', value: certificates.data?.length ?? 0, icon: 'award', tone: 'amber' },
        { label: 'Day streak', value: streak, icon: 'flame', tone: 'rose' },
      ]} />
    </header>
    <div className="dash-grid dash-top">
      <section className="panel dash-card next-learning" aria-labelledby="next-learning-title">
        <div className="next-copy">
          {action.label && <p className="dashboard-kicker">{action.label}</p>}
          <h2 id="next-learning-title">{action.title}</h2>
          {action.description && <p>{action.description}</p>}
          {action.lesson ? <LessonAction course={action.course} lesson={action.lesson}>{action.button}</LessonAction>
            : <Link className="button" href={action.href}>{action.button} <Icon name="arrow" /></Link>}
        </div>
        {focus && <ProgressRing value={focus.completed_lessons} max={focus.total_lessons || 1} size={112} stroke={11}
          label={`${focus.title}: ${focus.completed_lessons} of ${focus.total_lessons} lessons complete`} />}
      </section>
      <SessionCard session={nextSession} meetUrl={join?.state === 'open' ? meet.data.meet_url : null} joinOpensAt={join?.state === 'early' ? join.opensAt : null} error={sessions.error} />
    </div>
    {enrolments.error ? <p className="notice" role="status">Your courses could not be loaded.</p>
      : courses.length ? <section id="your-courses" className="dash-section" aria-labelledby="courses-title">
        <div className="section-heading">
          <h2 id="courses-title">Your courses</h2>
          <Link href="/dashboard/learning">See all</Link>
        </div>
        <CourseTiles courses={courses.slice(0, 6)} thumbnails={thumbnails} />
      </section>
      : <EmptyLearning suggestions={catalogue?.courses?.slice(0, 3)} />}
    <div className="dash-grid dash-pair">
      <StreakCard counts={counts} streak={streak} />
      <UpdatesCard items={items} error={updates.error} />
    </div>
    <section className="dash-section" aria-labelledby="certificates-title">
      <div className="section-heading">
        <h2 id="certificates-title">Certificates</h2>
        {certificates.data?.length > 0 && <Link href="/dashboard/certificates">See all</Link>}
      </div>
      {certificates.error ? <p className="hint">Certificates could not be loaded.</p>
        : <CertificateGallery certificates={certificates.data?.slice(0, 4)} />}
      <CertificateCelebration certificates={certificates.data ?? []} />
    </section>
  </main>
}

function notificationHref(kind, id) {
  if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) return null
  if (kind === 'payment') return '/dashboard/orders/' + id
  if (kind === 'assessment') return '/courses/' + id + '/quiz'
  if (kind === 'enrolment') return '/courses/' + id
  return null
}

export default async function Dashboard() {
  const { client, user, role } = await requireLearnerSession()
  return <Suspense fallback={<PageLoading label="Loading workspace…" shape="dashboard" workspace />}>
    {role === 'learner' ? <LearnerDashboard client={client} user={user} /> : <StaffOverview client={client} role={role} />}
  </Suspense>
}
