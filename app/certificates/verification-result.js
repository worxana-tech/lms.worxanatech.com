'use client'

import { useBrand } from '../brand-context'

export function VerificationResult({ result }) {
  const brand = useBrand()
  const record = result?.record
  return <div aria-live="polite">
    {result?.status === 'invalid' && <p className="notice">No valid certificate matches that name and certificate number.</p>}
    {result?.status === 'unavailable' && <p className="notice">Certificate verification is temporarily unavailable.</p>}
    {record && <div className="verified-result">
      <h2>Certificate verified for {record.learner_name}</h2>
      <p>{record.course_title}</p>
      <p>Issued <time dateTime={record.issued_at}>{record.issued_at.slice(0, 10)}</time> by {brand.organisation}.</p>
      {record.expires_at && (Date.parse(record.expires_at) <= Date.now()
        ? <p className="notice">This certificate expired on <time dateTime={record.expires_at}>{record.expires_at.slice(0, 10)}</time>.</p>
        : <p>Valid until <time dateTime={record.expires_at}>{record.expires_at.slice(0, 10)}</time>.</p>)}
    </div>}
  </div>
}
