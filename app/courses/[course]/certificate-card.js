import { platformSettings } from '../../../lib/platform-settings'
import Link from 'next/link'
import { claimCertificate, requestCertificate } from './quiz/actions'
import { dateInIndia } from '../../../lib/dates'
import { Icon } from '../../icons'

const NOTICES = {
  ineligible: 'The certificate is not available yet. Finish the requirements below first.',
  'request-error': 'Your request could not be sent. Check the requirements below and try again.',
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function requirements(status) {
  const items = []
  const { lessons, attendance } = status
  if (lessons?.required > 0) items.push({
    key: 'lessons', met: lessons.met, label: `Complete ${lessons.required}% of the lessons`,
    detail: `${lessons.done} of ${plural(lessons.total, 'lesson')} done`,
  })
  if (attendance?.required > 0) items.push({
    key: 'attendance', met: attendance.met, label: `Attend ${attendance.required}% of the live sessions`,
    detail: `${attendance.attended} of ${plural(attendance.total, 'session')} attended`,
  })
  const required = (status.quizzes ?? []).filter(quiz => quiz.required)
  if (status.quiz_rule === 'required' && !required.length) {
    items.push({ key: 'final', met: false, label: 'Pass the final quiz', detail: 'The final quiz is not open yet' })
  }
  for (const quiz of required) items.push({
    key: quiz.id, met: quiz.passed, label: `Pass “${quiz.title}”`,
    detail: quiz.passed ? `Passed${quiz.percent !== null ? ` with ${Math.round(Number(quiz.percent))}%` : ''}`
      : quiz.attempted && !quiz.released ? 'Waiting for results' : quiz.attempted ? 'Not passed yet' : 'Not attempted yet',
    href: `/courses/${status.course}/quiz/${quiz.id}`,
  })
  if (Number(status.min_score) > 0 && required.length) items.push({
    key: 'score', met: status.score_met, label: `Score at least ${Number(status.min_score)}% on ${required.length === 1 ? 'that quiz' : 'each of those quizzes'}`,
    detail: 'Separate from the pass mark',
  })
  return items
}

export async function CertificateCard({ course, status, notice }) {
  const { brand } = await platformSettings()
  if (!status?.enabled) return null
  status = { ...status, course }
  const items = requirements(status)
  const certificate = status.certificate
  const expired = certificate?.expires_at && Date.parse(certificate.expires_at) <= Date.now()
  const request = status.request
  return <section className="panel course-certificate" aria-labelledby="certificate-title" data-earned={certificate ? 'true' : undefined}>
    <span className="cert-seal" aria-hidden="true"><Icon name="award" /></span>
    <div>
      <h2 id="certificate-title">Completion certificate</h2>
      {notice === 'requested' && <p className="notice" role="status">Request sent. {brand.short} staff will review it and you will be notified.</p>}
      {NOTICES[notice] && <p className="notice" role="status">{NOTICES[notice]}</p>}
      {certificate ? <>
        <p>Issued {dateInIndia(certificate.issued_at)}{certificate.expires_at
          ? ` · ${expired ? 'Expired' : 'Valid until'} ${dateInIndia(certificate.expires_at)}` : ''}</p>
        <Link className="button secondary" href={`/dashboard/certificates/${certificate.id}`}><Icon name="award" />View certificate</Link>
      </> : <>
        {items.length ? <ul className="certificate-steps">
          {items.map(item => <li key={item.key} data-met={item.met || undefined}>
            <Icon name={item.met ? 'circleCheck' : 'clock'} />
            <span>{item.href ? <Link href={item.href}>{item.label}</Link> : item.label}<small>{item.detail}</small></span>
          </li>)}
          {status.issue === 'approve' && <li><Icon name="user" /><span>Approval by {brand.short} staff<small>{request?.status === 'pending' ? 'Requested, waiting for staff' : 'After you request it'}</small></span></li>}
        </ul> : <p>There is nothing to complete: the certificate is ready for you.</p>}
        <CertificateAction brand={brand} course={course} status={status} request={request} />
      </>}
    </div>
  </section>
}

function CertificateAction({ brand, course, status, request }) {
  if (!status.eligible) return <p className="hint">{{
    auto: 'Your certificate is issued automatically once you finish.',
    claim: 'A Claim certificate button appears here once you finish.',
    approve: 'Once you finish, request the certificate and ' + brand.short + ' staff will approve it.',
  }[status.issue]}</p>
  if (status.issue === 'approve') {
    if (request?.status === 'pending') return <p className="certificate-pending">
      <span className="quiz-chip" data-tone="accent">Waiting for approval</span> Requested {dateInIndia(request.requested_at)}</p>
    return <>
      {request?.status === 'rejected' && <p className="notice">Your last request was not approved{request.note ? `: ${request.note}` : '.'}</p>}
      <form action={requestCertificate.bind(null, course)}>
        <button className="button secondary">{request?.status === 'rejected' ? 'Request again' : 'Request certificate'}</button>
      </form>
    </>
  }
  return <form action={claimCertificate.bind(null, course)}>
    <button className="button secondary">{status.issue === 'auto' ? 'Get your certificate' : 'Claim certificate'}</button>
  </form>
}
