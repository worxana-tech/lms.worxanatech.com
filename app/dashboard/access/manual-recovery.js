'use client'

import { useActionState } from 'react'
import { createRecoveryLink } from './actions'

export function ManualRecovery({ email }) {
  const [result, action, pending] = useActionState(createRecoveryLink, {})
  return <form className="subsection" action={action}>
    <input type="hidden" name="email" value={email} />
    <p>Verify the learner on a phone call. Send the generated link in a private WhatsApp message.</p>
    <label>Verification note<textarea name="reason" required maxLength={500} rows={2} /></label>
    <label><input name="verified" type="checkbox" required /> I verified the learner on a phone call.</label>
    <button className="button" disabled={pending}>{pending ? 'Creating link…' : 'Create reset link'}</button>
    {result.error && <p role="alert">{result.error}</p>}
    {result.link && <p role="status">Copy this single-use link and send it privately to the verified learner:<br />
      <input aria-label="Password reset link" readOnly value={result.link} onFocus={event => event.target.select()} />
    </p>}
  </form>
}
