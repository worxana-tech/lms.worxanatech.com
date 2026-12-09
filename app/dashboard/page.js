import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sessionClient } from '../../lib/supabase'
import { signOut } from '../account/actions'

const titles = { learner: 'My learning', admin: 'Course administration', super_admin: 'Platform administration' }

function Metric({ label, value }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>
}

export default async function Dashboard() {
  const client = await sessionClient()
  if (!client) redirect('/account?status=unavailable')
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/account')
  const [{ data: profile, error }, enrolments, certificates] = await Promise.all([
    client.from('profiles').select('role').eq('id', user.id).single(),
    client.from('course_enrolments').select('courses(id,title)').eq('learner_id', user.id)
      .order('course_id'),
    client.from('course_certificates').select('id,course_title').eq('learner_id', user.id).order('issued_at'),
  ])
  const role = profile?.role
  const title = titles[role]
  const ownCourses = enrolments.data?.flatMap(record => record.courses ? [record.courses] : []) ?? []
  const staff = role === 'admin' || role === 'super_admin'
  const [published, drafts, waiting] = staff ? await Promise.all([
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'published'),
    client.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    role === 'super_admin' ? client.from('course_orders').select('id', { count: 'exact', head: true }).eq('status', 'paid') : null,
  ]) : []
  const name = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : ''

  return <main id="main" className="shell workspace-page">
    <section className="workspace-banner" aria-labelledby="dashboard-title">
      <p className="eyebrow">Worxana workspace</p>
      <h1 id="dashboard-title">{title || 'Your account'}</h1>
      {error || !title ? <p className="notice">We couldn’t load your profile. Please try again later.</p>
        : <p className="workspace-identity">{name || user.email}</p>}
      <div className="account-links">
        <Link href="/">Browse courses</Link>
        <Link href="/dashboard/profile">Edit profile</Link>
        {role === 'learner' && <Link href="/dashboard/orders">My orders</Link>}
        {role === 'super_admin' && <>
          <Link href="/dashboard/orders">Payments and approvals</Link>
          <Link href="/dashboard/access">Account access and audit log</Link>
        </>}
        {staff && <Link href="/dashboard/courses">Manage courses</Link>}
        <form action={signOut}><button type="submit" className="button">Sign out</button></form>
      </div>
    </section>
    {staff && <dl className="workspace-metrics">
      <Metric label="Published courses" value={published.count ?? 'Unavailable'} />
      <Metric label="Draft courses" value={drafts.count ?? 'Unavailable'} />
      {waiting && <Metric label="Paid orders awaiting access" value={waiting.count ?? 'Unavailable'} />}
    </dl>}
    {role === 'learner' && <>
      <dl className="workspace-metrics">
        <Metric label="Available courses" value={enrolments.error ? 'Unavailable' : ownCourses.length} />
        <Metric label="Certificates earned" value={certificates.error ? 'Unavailable' : certificates.data.length} />
      </dl>
      <section className="workspace-section">
      <h2>Your courses</h2>
      {enrolments.error ? <p className="notice">Your courses could not be loaded.</p>
        : ownCourses.length > 0
          ? <ul>{ownCourses.map(course =>
            <li key={course.id}><h3>{course.title}</h3><Link href={`/courses/${course.id}`}>Open course →</Link></li>
          )}</ul>
          : <p className="notice">Courses will appear here when Worxana grants you access.</p>}
    </section></>}
    {certificates.data?.length > 0 && <section className="editor-panel">
      <h2>My certificates</h2>
      <ul>{certificates.data.map(certificate => <li key={certificate.id}>
        <Link href={`/dashboard/certificates/${certificate.id}`}>{certificate.course_title}</Link>
      </li>)}</ul>
    </section>}
  </main>
}
