'use client'

import { useBrand } from '../../brand-context'

import { useActionState } from 'react'
import { verifyHolder } from './actions'

export function VerificationForm({ certificate }) {
  const brand = useBrand()
  const [result, action, pending] = useActionState(verifyHolder.bind(null, certificate), null)
  return <section className="panel">
    <form action={action}>
      <label>Certificate holder<input name="name" autoComplete="off" required maxLength={120} /></label>
      <button className="button" disabled={pending}>{pending ? 'Verifying…' : 'Verify certificate'}</button>
    </form>
    <div aria-live="polite">
      {result?.status === 'invalid' && <p className="notice">No valid certificate matches that name and certificate number.</p>}
      {result?.status === 'unavailable' && <p className="notice">Certificate verification is temporarily unavailable.</p>}
      {result?.record && <>
        <h2>Certificate verified for {result.record.learner_name}</h2>
        <p>{result.record.course_title}</p>
        <p>Issued <time dateTime={result.record.issued_at}>{result.record.issued_at.slice(0, 10)}</time> by {brand.organisation}.</p>
        {result.record.expires_at && (Date.parse(result.record.expires_at) <= Date.now()
          ? <p className="notice">This certificate expired on <time dateTime={result.record.expires_at}>{result.record.expires_at.slice(0, 10)}</time>.</p>
          : <p>Valid until <time dateTime={result.record.expires_at}>{result.record.expires_at.slice(0, 10)}</time>.</p>)}
      </>}
    </div>
  </section>
}
