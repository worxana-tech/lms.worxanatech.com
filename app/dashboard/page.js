import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sessionClient } from '../../lib/supabase'
import { signOut } from '../account/actions'

const titles = { learner: 'My learning', admin: 'Course administration', super_admin: 'Platform administration' }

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
  const title = titles[profile?.role]

  return <main id="main" className="shell">
    <section className="panel" aria-labelledby="dashboard-title">
      <h1 id="dashboard-title">{title || 'Your account'}</h1>
      {error || !title ? <p className="notice">We couldn’t load your profile. Please try again later.</p>
        : <p className="hint">Signed in as {user.email}</p>}
      <div className="account-links">
        <Link href="/">Browse courses</Link>
        {profile?.role === 'learner' && <Link href="/dashboard/orders">My orders</Link>}
        {profile?.role === 'super_admin' && <Link href="/dashboard/orders">Payments and approvals</Link>}
        {['admin', 'super_admin'].includes(profile?.role) && <Link href="/dashboard/courses">Manage courses</Link>}
        <form action={signOut}><button type="submit" className="button">Sign out</button></form>
      </div>
    </section>
    {profile?.role === 'learner' && <section className="editor-panel">
      <h2>Your courses</h2>
      {enrolments.error ? <p className="notice">Your courses could not be loaded.</p>
        : enrolments.data.some(record => record.courses)
          ? <ul>{enrolments.data.filter(record => record.courses).map(({ courses }) =>
            <li key={courses.id}><Link href={`/courses/${courses.id}`}>{courses.title}</Link></li>
          )}</ul>
          : <p className="notice">Courses will appear here when Worxana grants you access.</p>}
    </section>}
    {certificates.data?.length > 0 && <section className="editor-panel">
      <h2>My certificates</h2>
      <ul>{certificates.data.map(certificate => <li key={certificate.id}>
        <Link href={`/dashboard/certificates/${certificate.id}`}>{certificate.course_title}</Link>
      </li>)}</ul>
    </section>}
  </main>
}
