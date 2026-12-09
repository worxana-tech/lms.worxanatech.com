import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sessionClient } from '../../../lib/supabase'
import { updateProfile } from '../../account/actions'

const messages = {
  saved: 'Your profile was updated.',
  invalid: 'Enter a full name of up to 120 characters.',
  error: 'We couldn’t update your profile. Try again in a few minutes.',
}

export default async function ProfilePage({ searchParams }) {
  const client = await sessionClient()
  if (!client) redirect('/account?status=unavailable')
  const { data: { user } } = await client.auth.getUser()
  if (!user) redirect('/account')

  const { status } = await searchParams
  const message = typeof status === 'string' && Object.hasOwn(messages, status) ? messages[status] : null
  const fullName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : ''

  return <main id="main" className="shell workspace-page">
    <section className="panel auth-panel" aria-labelledby="profile-title">
      <h1 id="profile-title">Edit your profile</h1>
      <p>{user.email}</p>
      {message && <p className="notice" role="status">{message}</p>}
      <form action={updateProfile}>
        <label>Full name
          <input name="fullName" autoComplete="name" required maxLength={120} defaultValue={fullName} />
        </label>
        <p className="hint">Your name appears on certificates you earn from now on.</p>
        <button type="submit" className="button">Save profile</button>
      </form>
      <div className="account-links"><Link href="/dashboard">Back to dashboard</Link></div>
    </section>
  </main>
}
