'use client'

import { useActionState } from 'react'
import { updateProfile } from '../../account/actions'

const messages = {
  saved: 'Your profile was updated.',
  name: 'Enter your full name, up to 120 characters.',
  phone: 'Enter a phone number with 5 to 30 digits. Spaces, +, - and brackets are fine.',
  summary: 'Keep the professional summary to 1,000 characters.',
  error: 'We couldn’t update your profile. Try again in a few minutes.',
}

// What was typed comes back with the answer, so a refused save never empties the form.
export function DetailsForm({ details }) {
  const [state, action, pending] = useActionState(updateProfile, null)
  const values = state?.values ?? details
  const saved = state?.status === 'saved'
  return <form action={action} className="settings-group settings-form">
    <label className="settings-field"><span>Full name</span>
      <input name="fullName" autoComplete="name" required maxLength={120} defaultValue={values.fullName} aria-invalid={state?.status === 'name' || undefined} />
    </label>
    <label className="settings-field"><span>Phone</span><input name="phone" type="tel" autoComplete="tel" maxLength={30} placeholder="Optional"
      defaultValue={values.phone} aria-invalid={state?.status === 'phone' || undefined} /></label>
    <label className="settings-field settings-field-stack"><span>Professional summary</span><textarea name="summary" maxLength={1000} rows={4}
      placeholder="A line or two about your role and goals" defaultValue={values.summary} aria-invalid={state?.status === 'summary' || undefined} /></label>
    {state && <p className={saved ? 'notice settings-notice' : 'notice settings-notice error'} role={saved ? 'status' : 'alert'}>{messages[state.status]}</p>}
    <div className="settings-actions">
      <p className="hint">Your name appears on certificates you earn from now on.</p>
      <button type="submit" className="button" disabled={pending}>{pending ? 'Saving…' : 'Save changes'}</button>
    </div>
  </form>
}
