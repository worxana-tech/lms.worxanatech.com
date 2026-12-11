import Link from 'next/link'
import { requireLearnerSession } from '../../lib/course-access'
import { dateTimeInIndia } from '../../lib/dates'
import { signOut } from '../account/actions'
import { openLesson } from '../courses/[course]/actions'
import { Icon } from '../icons'
import { printableName } from '../../lib/pdf-text'

const titles = { learner: 'My learning', admin: 'Course administration', super_admin: 'Platform administration' }
const staffTools = [
  { href: '/dashboard/orders', icon: 'wallet', title: 'Payments and approvals', text: 'Record verified bank payments and approve access.', superAdmin: true },
  { href: '/dashboard/courses', icon: 'book', title: 'Manage courses', text: 'Courses, lessons, sessions and assessments.' },
  { href: '/dashboard/learners', icon: 'users', title: 'Manage learners', text: 'Learner records, access and progress.' },
  { href: '/dashboard/paths', icon: 'route', title: 'Manage learning paths', text: 'Group courses into guided paths.' },
  { href: '/dashboard/commerce', icon: 'tag', title: 'Coupons and payment window', text: 'Discount codes and how long orders stay open.', superAdmin: true },
  { href: '/dashboard/access', icon: 'shield', title: 'Account access and audit log', text: 'Roles, deactivated accounts and the change history.', superAdmin: true },
  { href: '/dashboard/drive-sharing', icon: 'share', title: 'Drive sharing to remove', text: 'Recordings to unshare after access ends.', superAdmin: true },
]

function Metric({ label, value }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>
}

export default async function Dashboard() {
  const { client, user, role } = await requireLearnerSession()
  const title = titles[role]
  const staff = role === 'admin' || role === 'super_admin'
  const [published, drafts, waiting, staffSummary] = staff ? await Promise.all([
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'published'),
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    role === 'super_admin' ? client.from('course_orders').select('id', { count: 'exact', head: true }).eq('status', 'paid') : null,
    client.rpc('staff_learning_summary'),
  ]) : []
  const [enrolments, certificates, sessions, notifications] = role === 'learner' ? await Promise.all([
    client.rpc('learner_course_overview').order('title').order('course_id'),
    client.from('course_certificates').select('id,course_title,learner_name').eq('learner_id', user.id).order('issued_at'),
    client.rpc('dashboard_sessions'),
    client.from('learner_notifications').select('id,kind,entity_id,message,created_at').order('created_at', { ascending: false }).order('id').limit(15),
  ]) : []
  const ownCourses = enrolments?.data ?? []
  const name = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : ''

  return <main id="main" className="shell workspace-page">
    <section className="workspace-banner" aria-labelledby="dashboard-title">
      <div className="workspace-heading">
        <div>
          <h1 id="dashboard-title">{title || 'Your account'}</h1>
          <p className="workspace-identity">{name || user.email}</p>
        </div>
        <form action={signOut}><button type="submit" className="workspace-signout">Sign out</button></form>
      </div>
      <nav className="account-links" aria-label="Dashboard tools">
        <Link href="/">Browse courses</Link>
        <Link href="/dashboard/profile">Edit profile</Link>
        {role === 'learner' && <Link href="/dashboard/orders">My orders</Link>}
        {role === 'super_admin' && <>
          <Link href="/dashboard/orders">Payments and approvals</Link>
          <Link href="/dashboard/commerce">Coupons and payment window</Link>
          <Link href="/dashboard/access">Account access and audit log</Link>
          <Link href="/dashboard/drive-sharing">Drive sharing to remove</Link>
        </>}
        {staff && <><Link href="/dashboard/courses">Manage courses</Link><Link href="/dashboard/paths">Manage learning paths</Link><Link href="/dashboard/learners">Manage learners</Link></>}
      </nav>
    </section>
    {staff && <dl className="workspace-metrics">
      <Metric label="Published courses" value={published.count ?? 'Unavailable'} />
      <Metric label="Draft courses" value={drafts.count ?? 'Unavailable'} />
      <Metric label="Active learners" value={staffSummary.data?.active_learners ?? 'Unavailable'} />
      <Metric label="Certificates issued" value={staffSummary.data?.certificates ?? 'Unavailable'} />
      <Metric label="Upcoming sessions" value={staffSummary.data?.upcoming_sessions ?? 'Unavailable'} />
      {waiting && <Metric label="Paid orders awaiting access" value={waiting.count ?? 'Unavailable'} />}
    </dl>}
    {staff && <nav className="tool-grid" aria-label="Administration">
      {staffTools.filter(tool => role === 'super_admin' || !tool.superAdmin).map(tool => <Link className="tool-card" href={tool.href} key={tool.href}>
        <span className="tool-icon"><Icon name={tool.icon} /></span>
        <span className="tool-text"><strong>{tool.title}</strong><span>{tool.text}</span></span>
        <Icon name="arrow" className="tool-arrow" />
      </Link>)}
    </nav>}
    {role === 'learner' && <>
      <dl className="workspace-metrics">
        <Metric label="Available courses" value={enrolments.error ? 'Unavailable' : ownCourses.length} />
        <Metric label="Certificates earned" value={certificates.error ? 'Unavailable' : certificates.data.length} />
      </dl>
      <section className="workspace-section">
      <h2>Your courses</h2>
      {enrolments.error ? <p className="notice">Your courses could not be loaded.</p>
        : ownCourses.length > 0
          ? <ul className="record-list">{ownCourses.map(course => {
            const percent = course.total_lessons ? Math.round(course.completed_lessons * 100 / course.total_lessons) : 0
            return <li key={course.course_id}><h3>{course.title}</h3>
              <label>Lesson progress · {percent}%<progress value={percent} max={100}>{percent}%</progress></label>
              <p className="hint">Access granted {dateTimeInIndia(course.granted_at)} IST</p>
              <div className="account-links">
                <Link href={`/courses/${course.course_id}`}>Course details</Link>
                {course.continue_lesson && <form action={openLesson.bind(null, course.course_id, course.continue_lesson, false)}>
                  <button className="button">Continue learning</button>
                </form>}
                {course.quiz_pending && <Link href={`/courses/${course.course_id}/quiz`}>Pending assessment</Link>}
              </div>
            </li>
          })}</ul>
          : <div className="catalogue-empty">
            <p>Courses will appear here when Worxana grants you access. In the meantime, you can try a free practice case.</p>
            <Link href="/practice">Visit the practice desk →</Link>
          </div>}
    </section>
    <div className="workspace-columns">
      <section className="panel"><h2>Upcoming and live sessions</h2>
        {sessions.error ? <p className="notice">Sessions could not be loaded.</p> : sessions.data.length ? <ul>{sessions.data.map(session =>
          <li key={session.id}><Link href={`/courses/${session.course_id}/lessons/${session.id}`}>{session.title}</Link>
            <p>{session.course_title} · <time dateTime={session.starts_at}>{dateTimeInIndia(session.starts_at)} IST</time>
              {session.in_progress && <> · In progress until <time dateTime={session.ends_at}>{dateTimeInIndia(session.ends_at)} IST</time></>}</p></li>)}</ul>
          : <p>No upcoming or live sessions.</p>}
      </section>
      <section className="panel"><h2>Notifications</h2>
        {notifications.error ? <p className="notice">Notifications could not be loaded.</p> : notifications.data.length ? <ul>{notifications.data.map(item => {
          const path = item.kind === 'payment' ? `/dashboard/orders/${item.entity_id}` : `/courses/${item.entity_id}${item.kind === 'assessment' ? '/quiz' : ''}`
          return <li key={item.id}>{item.entity_id ? <Link href={path}>{item.message}</Link> : item.message}
            <p className="hint">{dateTimeInIndia(item.created_at)} IST</p></li>
        })}</ul> : <p>No recent notifications.</p>}
      </section>
    </div></>}
    {certificates?.data?.length > 0 && <section className="editor-panel">
      <h2>My certificates</h2>
      <ul className="certificate-list">{certificates.data.map(certificate => <li key={certificate.id}>
        <Link href={`/dashboard/certificates/${certificate.id}`}>{certificate.course_title}</Link>
        {printableName(certificate.learner_name) && printableName(certificate.course_title) && <a className="order-invoice" href={`/dashboard/certificates/${certificate.id}/pdf`} download
          aria-label={`Download the ${certificate.course_title} certificate as a PDF`}><Icon name="download" />PDF</a>}
      </li>)}</ul>
    </section>}
  </main>
}
