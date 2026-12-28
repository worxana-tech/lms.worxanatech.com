import { PageHeading } from '../heading'
import Link from 'next/link'
import { requireLearnerSession } from '../../../lib/course-access'
import { changePassword, signOut, updateProfilePhoto } from '../../account/actions'
import { Icon } from '../../icons'
import { PhotoPicker } from './photo-picker'
import { DetailsForm } from './details-form'

const messages = {
  'photo-invalid': 'Choose a JPEG, PNG or WebP image up to 2 MB.',
  'photo-saved': 'Your profile photo was updated.',
  'password-invalid': 'Enter your current password and a new password of at least 8 characters.',
  'password-error': 'The password could not be changed. Check your current password and try again.',
  'password-saved': 'Your password was changed.',
  error: 'We couldn’t update your profile. Try again in a few minutes.',
}

function initialsOf(name, email) {
  const words = (name || email || 'W').split(/[\s@.]+/).filter(Boolean).slice(0, 2)
  return words.map(word => Array.from(word)[0]).join('').toUpperCase()
}

function Row({ href, icon, tone, label, detail }) {
  return <Link className="settings-row" href={href} prefetch={false}>
    <span className={`settings-icon tone-${tone}`} aria-hidden="true"><Icon name={icon} /></span>
    <span className="settings-label">{label}</span>
    {detail && <span className="settings-detail">{detail}</span>}
    <Icon name="chevronRight" className="row-chevron" />
  </Link>
}

export const metadata = { title: 'Profile' }

export default async function ProfilePage({ searchParams }) {
  const { client, user, role } = await requireLearnerSession()
  const [{ data: photo }, certificates, orders] = await Promise.all([
    client.storage.from('profile-photos').createSignedUrl(user.id, 300),
    role === 'learner' ? client.from('course_certificates').select('id', { count: 'exact', head: true }).eq('learner_id', user.id) : null,
    role === 'learner' ? client.from('course_orders').select('id', { count: 'exact', head: true }).eq('learner_id', user.id) : null,
  ])
  const { status } = await searchParams
  const message = typeof status === 'string' && Object.hasOwn(messages, status) ? messages[status] : null
  const failed = typeof status === 'string' && /invalid|error/.test(status)
  const text = value => typeof value === 'string' ? value : ''
  const fullName = text(user.user_metadata?.full_name)
  const roleLabel = { learner: 'Learner', admin: 'Course admin', super_admin: 'Super admin' }[role] ?? 'Member'
  return <main id="main" className="dashboard-overview settings-page">
    <PageHeading section="You" title="Profile" description="Update your personal details, picture and password." />
    <section className="profile-hero panel" aria-labelledby="profile-title">
      <div className="avatar-wrap">
        {photo?.signedUrl ? <img className="avatar-photo" src={photo.signedUrl} width="112" height="112" alt="Your profile photo" />
          : <span className="avatar-photo avatar-initials" aria-hidden="true">{initialsOf(fullName, user.email)}</span>}
        <PhotoPicker action={updateProfilePhoto} />
      </div>
      <h2 id="profile-title">{fullName || 'Your profile'}</h2>
      <p className="profile-email">{user.email}</p>
      <p className="profile-role">{roleLabel}</p>
    </section>
    {message && <p className={failed ? 'notice settings-notice error' : 'notice settings-notice'} role={failed ? 'alert' : 'status'}>{message}</p>}
    {role === 'learner' && <nav className="settings-group" aria-label="Your learning">
      <Row href="/dashboard/learning" icon="book" tone="violet" label="My courses" />
      <Row href="/dashboard/certificates" icon="award" tone="amber" label="Certificates" detail={certificates?.count ?? undefined} />
      <Row href="/dashboard/orders" icon="wallet" tone="teal" label="Orders and invoices" detail={orders?.count ?? undefined} />
    </nav>}
    <section aria-labelledby="details-title">
      <h2 className="settings-heading" id="details-title">Personal details</h2>
      <DetailsForm details={{ fullName, phone: text(user.user_metadata?.profile_phone), summary: text(user.user_metadata?.professional_summary) }} />
    </section>
    <section aria-labelledby="security-title">
      <h2 className="settings-heading" id="security-title">Security</h2>
      <details className="settings-group settings-disclosure" open={typeof status === 'string' && status.startsWith('password-') && status !== 'password-saved'}>
        <summary className="settings-row">
          <span className="settings-icon tone-rose" aria-hidden="true"><Icon name="key" /></span>
          <span className="settings-label">Change password</span>
          <Icon name="chevronRight" className="row-chevron" />
        </summary>
        <form action={changePassword} className="settings-form">
          <label className="settings-field"><span>Current</span><input name="currentPassword" type="password" autoComplete="current-password" maxLength={72} required /></label>
          <label className="settings-field"><span>New</span><input name="newPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required placeholder="At least 8 characters" /></label>
          <div className="settings-actions"><button type="submit" className="button">Change password</button></div>
        </form>
      </details>
    </section>
    <form action={signOut} className="settings-group">
      <button type="submit" className="settings-row settings-signout">
        <span className="settings-icon tone-gray" aria-hidden="true"><Icon name="logout" /></span>
        <span className="settings-label">Sign out</span>
      </button>
    </form>
  </main>
}
