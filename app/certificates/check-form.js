'use client'

import { useActionState, useState } from 'react'
import { VerificationResult } from './verification-result'
import { checkCertificate } from './actions'

export function CheckForm() {
  const [certificate, setCertificate] = useState('')
  const [name, setName] = useState('')
  const [result, action, pending] = useActionState(checkCertificate, null)
  return <section className="panel">
    <form action={action}>
      <label>Certificate ID or link<input name="certificate" autoComplete="off" autoCapitalize="none" spellCheck={false} required
        value={certificate} onChange={event => setCertificate(event.target.value)} /></label>
      <label>Name on the certificate<input name="name" autoComplete="off" required maxLength={120}
        value={name} onChange={event => setName(event.target.value)} /></label>
      <button className="button" disabled={pending}>{pending ? 'Checking…' : 'Check certificate'}</button>
    </form>
    <VerificationResult result={result} />
  </section>
}
