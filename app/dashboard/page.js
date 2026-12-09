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
  const { data: profile, error } = await client.from('profiles').select('role').eq('id', user.id).single()
  const title = titles[profile?.role]

  return <main id="main" className="shell">
    <section className="panel" aria-labelledby="dashboard-title">
      <h1 id="dashboard-title">{title || 'Your account'}</h1>
      {error || !title ? <p className="notice">We couldn’t load your profile. Please try again later.</p>
        : <p className="hint">Signed in as {user.email}</p>}
      <div className="account-links">
        <Link href="/">Browse courses</Link>
        <form action={signOut}><button type="submit" className="button">Sign out</button></form>
      </div>
    </section>
  </main>
}
