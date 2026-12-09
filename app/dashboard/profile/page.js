import Link from 'next/link'
import { requireLearnerSession } from '../../../lib/course-access'
import { changePassword, updateProfile, updateProfilePhoto } from '../../account/actions'

const messages = {
  saved: 'Your profile was updated.',
  invalid: 'Check the name, phone number and professional summary.',
  'photo-invalid': 'Choose a JPEG, PNG or WebP image up to 2 MB.',
  'photo-saved': 'Your profile photo was updated.',
  'password-invalid': 'Enter your current password and a new password of at least 8 characters.',
  'password-error': 'The password could not be changed. Check your current password and try again.',
  'password-saved': 'Your password was changed.',
  error: 'We couldn’t update your profile. Try again in a few minutes.',
}

export default async function ProfilePage({ searchParams }) {
  const { client, user } = await requireLearnerSession()
  const { data: photo } = await client.storage.from('profile-photos').createSignedUrl(user.id, 60)

  const { status } = await searchParams
  const message = typeof status === 'string' && Object.hasOwn(messages, status) ? messages[status] : null
  const fullName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : ''

  return <main id="main" className="shell workspace-page">
    <section className="panel auth-panel" aria-labelledby="profile-title">
      <h1 id="profile-title">Edit your profile</h1>
      <p>{user.email}</p>
      {message && <p className="notice" role="status">{message}</p>}
      {photo?.signedUrl && <img className="profile-photo" src={photo.signedUrl} width="80" height="80" alt="Your profile photo" />}
      <form action={updateProfile}>
        <label>Full name
          <input name="fullName" autoComplete="name" required maxLength={120} defaultValue={fullName} />
        </label>
        <label>Phone number<input name="phone" type="tel" autoComplete="tel" maxLength={30}
          defaultValue={typeof user.user_metadata?.profile_phone === 'string' ? user.user_metadata.profile_phone : ''} /></label>
        <label>Professional summary<textarea name="summary" maxLength={1000} rows={4}
          defaultValue={typeof user.user_metadata?.professional_summary === 'string' ? user.user_metadata.professional_summary : ''} /></label>
        <p className="hint">Your name appears on certificates you earn from now on.</p>
        <button type="submit" className="button">Save profile</button>
      </form>
      <form className="subsection" action={updateProfilePhoto}>
        <label>Profile photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
        <button type="submit" className="button">Save photo</button>
      </form>
      <form className="subsection" action={changePassword}>
        <h2>Change your password</h2>
        <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" maxLength={72} required /></label>
        <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required /></label>
        <button type="submit" className="button">Change password</button>
      </form>
      <div className="account-links"><Link href="/dashboard">Back to dashboard</Link></div>
    </section>
  </main>
}
