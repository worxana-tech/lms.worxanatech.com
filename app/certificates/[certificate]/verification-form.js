'use client'

import { useActionState, useState } from 'react'
import { VerificationResult } from '../verification-result'
import { verifyHolder } from './actions'

export function VerificationForm({ certificate }) {
  const [name, setName] = useState('')
  const [result, action, pending] = useActionState(verifyHolder.bind(null, certificate), null)
  return <section className="panel">
    <form action={action}>
      <label>Certificate holder<input name="name" autoComplete="off" required maxLength={120} value={name}
        onChange={event => setName(event.target.value)} /></label>
      <button className="button" disabled={pending}>{pending ? 'Verifying…' : 'Verify certificate'}</button>
    </form>
    <VerificationResult result={result} />
  </section>
}
