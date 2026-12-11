import Link from 'next/link'
import { requireLearnerSession } from '../../lib/course-access'
import { dateTimeInIndia } from '../../lib/dates'
import { orderDisplayStatus } from '../../lib/money'
import { nextCourseLesson } from '../../lib/next-lesson'
import { Icon } from '../icons'
import { openLesson } from '../courses/[course]/actions'

function LessonAction({ course, lesson, children }) {
  return <form action={openLesson.bind(null, course, lesson, false)}>
    <button className="button">{children} <Icon name="arrow" /></button>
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
  return <main id="main" className="dashboard-overview">
    <div className="workspace-banner dashboard-heading">
      <p>{finance ? 'Platform administration' : 'Course administration'}</p>
      <h1>Overview</h1>
    </div>
    <section className="panel dashboard-card attention-card" aria-labelledby="attention-title">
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
    <section className="panel dashboard-card">
      <h2>Upcoming sessions</h2>
      <SessionList sessions={sessions} staff />
    </section>
    <section className="panel dashboard-card">
      <h2>Platform activity</h2>
      <dl className="dashboard-stats">
        {[
          ['Published courses', published.count], ['Draft courses', drafts.count],
          ['Active learners', summary.data?.active_learners], ['Certificates issued', summary.data?.certificates],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? 'Unavailable'}</dd></div>)}
      </dl>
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
  const [enrolments, certificates, sessions, notifications, orders] = await Promise.all([
    client.rpc('learner_course_overview').order('title').order('course_id'),
    client.from('course_certificates').select('id,course_title').eq('learner_id', user.id).order('issued_at', { ascending: false }),
    client.rpc('dashboard_sessions'),
    client.from('learner_notifications').select('id,kind,entity_id,message,created_at').order('created_at', { ascending: false }).order('id').limit(15),
    client.from('course_orders').select('id,item_title,status,paid_at,payment_due_at,amount_paise,received_paise,refunded_paise,cancellation_requested_at,courses(title)')
      .eq('learner_id', user.id).in('status', ['pending', 'paid']).order('status').order('placed_at', { ascending: false }).limit(10),
  ])
  const courses = enrolments.data ?? []
  const action = await nextLearningAction(client, user, courses, sessions.data ?? [], orders.data ?? [])
  return <main id="main" className="dashboard-overview">
    <div className="workspace-banner dashboard-heading"><h1>My learning</h1></div>
    <section className="panel dashboard-card next-learning" aria-labelledby="next-learning-title">
      {action.label && <p className="dashboard-kicker">{action.label}</p>}
      <h2 id="next-learning-title">{action.title}</h2>
      {action.description && <p>{action.description}</p>}
      {action.lesson ? <LessonAction course={action.course} lesson={action.lesson}>{action.button}</LessonAction>
        : <Link className="button" href={action.href}>{action.button} <Icon name="arrow" /></Link>}
    </section>
    <div className="dashboard-columns">
      <section id="your-courses" className="panel dashboard-card">
        <h2>Your courses</h2>
        {enrolments.error ? <p className="hint" role="status">Your courses could not be loaded.</p>
          : courses.length ? <ul className="dashboard-list course-progress-list">{courses.map(course => <li key={course.course_id}>
            <Link href={courseHref(course.course_id)}>{course.title}</Link>
            <label>{course.completed_lessons} of {course.total_lessons} lessons complete
              <progress value={course.completed_lessons} max={course.total_lessons || 1} />
            </label>
          </li>)}</ul> : <div className="dashboard-empty">
            <p>Once you enrol, your courses and progress will appear here.</p>
            <Link href="/catalogue">Browse courses</Link>
          </div>}
      </section>
      <section className="panel dashboard-card">
        <h2>Upcoming sessions</h2>
        <SessionList sessions={sessions} />
      </section>
    </div>
    <details className="panel dashboard-card dashboard-disclosure">
      <summary>Notifications{notifications.data?.length ? ' (' + notifications.data.length + ')' : ''}</summary>
      {notifications.error ? <p className="hint">Notifications could not be loaded.</p>
        : notifications.data?.length ? <ul className="dashboard-list">{notifications.data.map(item => {
          const path = item.kind === 'payment' ? '/dashboard/orders/' + item.entity_id
            : courseHref(item.entity_id) + (item.kind === 'assessment' ? '/quiz' : '')
          return <li key={item.id}><div>{item.entity_id ? <Link href={path}>{item.message}</Link> : item.message}
            <p>{dateTimeInIndia(item.created_at)} IST</p></div></li>
        })}</ul> : <p className="hint">No recent notifications.</p>}
    </details>
    <details className="panel dashboard-card dashboard-disclosure">
      <summary>My certificates{certificates.data?.length ? ' (' + certificates.data.length + ')' : ''}</summary>
      {certificates.error ? <p className="hint">Certificates could not be loaded.</p>
        : certificates.data?.length ? <ul className="dashboard-list">{certificates.data.map(certificate => <li key={certificate.id}>
          <Link href={'/dashboard/certificates/' + certificate.id}>{certificate.course_title}</Link>
        </li>)}</ul> : <p className="hint">Your earned certificates will appear here.</p>}
    </details>
  </main>
}

export default async function Dashboard() {
  const { client, user, role } = await requireLearnerSession()
  return role === 'learner' ? <LearnerDashboard client={client} user={user} /> : <StaffOverview client={client} role={role} />
}
