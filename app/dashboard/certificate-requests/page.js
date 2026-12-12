import Link from 'next/link'
import { requireCourseStaff } from '../../../lib/course-access'
import { dateTimeInIndia } from '../../../lib/dates'
import { Icon } from '../../icons'
import { decideRequest } from './actions'

const NOTICES = {
  approved: 'Certificate issued. The learner has been notified.',
  declined: 'Request declined. The learner has been notified and can request again.',
  stale: 'This request was already decided, or the learner no longer meets the certificate requirements.',
  invalid: 'Keep the note under 500 characters.',
  error: 'The decision could not be saved. Try again.',
}

export const metadata = { title: 'Certificate requests' }

export default async function CertificateRequests({ searchParams }) {
  const { client } = await requireCourseStaff()
  const { status } = await searchParams
  const [pending, recent] = await Promise.all([
    client.from('certificate_requests').select('id,course_id,learner_id,requested_at,courses(title)')
      .eq('status', 'pending').order('requested_at').limit(100),
    client.from('certificate_requests').select('id,course_id,learner_id,status,decided_at,note,certificate_id,courses(title)')
      .neq('status', 'pending').order('decided_at', { ascending: false }).limit(20),
  ])
  if (pending.error || recent.error) throw new Error('Certificate requests could not load')
  const ids = [...new Set([...pending.data, ...recent.data].map(row => row.learner_id))]
  const [people, progress] = await Promise.all([
    ids.length ? client.rpc('staff_people', { ids }) : Promise.resolve({ data: [] }),
    Promise.all(pending.data.map(row => client.rpc('staff_certificate_progress', { course: row.course_id, learner: row.learner_id })
      .then(result => [row.id, result.data]))),
  ])
  const names = new Map((people.data ?? []).map(person => [person.id, person]))
  const progressOf = new Map(progress)
  return <main id="main" className="shell workspace-page">
    <header className="workspace-banner dashboard-heading">
      <h1>Certificate requests</h1>
      <p>Courses set to “Staff approve each one” send requests here once a learner meets every requirement.</p>
    </header>
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    {pending.data.length === 0 ? <section className="panel editor-panel"><p className="hint">No requests are waiting.</p></section>
      : <ul className="marking-list">{pending.data.map(row => {
        const person = names.get(row.learner_id)
        const check = progressOf.get(row.id)
        return <li key={row.id} className="panel">
          <header className="marking-head">
            <div>
              <strong>{person?.full_name || person?.email || 'Learner'}</strong>
              <p className="hint">{person?.email} · <Link href={`/dashboard/courses/${row.course_id}?view=certificate`}>{row.courses?.title}</Link></p>
            </div>
            <time dateTime={row.requested_at}>{dateTimeInIndia(row.requested_at)} IST</time>
          </header>
          {check && <ul className="request-facts">
            <li data-met={check.lessons.met || undefined}><Icon name={check.lessons.met ? 'circleCheck' : 'clock'} />
              Lessons {check.lessons.done} of {check.lessons.total}</li>
            {check.attendance.required > 0 && <li data-met={check.attendance.met || undefined}><Icon name={check.attendance.met ? 'circleCheck' : 'clock'} />
              Sessions {check.attendance.attended} of {check.attendance.total}</li>}
            {check.quizzes.filter(quiz => quiz.required).map(quiz => <li key={quiz.id} data-met={quiz.passed || undefined}>
              <Icon name={quiz.passed ? 'circleCheck' : 'clock'} />{quiz.title}{quiz.percent !== null ? ` · ${Math.round(Number(quiz.percent))}%` : ''}</li>)}
            {check.score !== null && <li>Score {Math.round(Number(check.score))}%{check.grade ? ` · ${check.grade}` : ''}</li>}
            {!check.eligible && <li className="request-warning">No longer meets every requirement</li>}
          </ul>}
          <div className="request-decision">
            <form action={decideRequest.bind(null, row.id, true)}><button className="button" disabled={check && !check.eligible}>Approve and issue</button></form>
            <form action={decideRequest.bind(null, row.id, false)} className="request-decline">
              <label>Reason for declining <span className="optional">optional, shown to the learner</span>
                <input name="note" maxLength={500} /></label>
              <button className="button secondary">Decline</button>
            </form>
          </div>
        </li>
      })}</ul>}
    {recent.data.length > 0 && <section className="panel editor-panel">
      <h2>Recent decisions</h2>
      <ul className="request-history">{recent.data.map(row => {
        const person = names.get(row.learner_id)
        return <li key={row.id}>
          <span className="quiz-chip" data-tone={row.status === 'approved' ? 'good' : 'muted'}>{row.status === 'approved' ? 'Approved' : 'Declined'}</span>
          <span><strong>{person?.full_name || person?.email || 'Learner'}</strong> · {row.courses?.title}{row.note ? ` · “${row.note}”` : ''}</span>
          <time dateTime={row.decided_at}>{dateTimeInIndia(row.decided_at)} IST</time>
        </li>
      })}</ul>
    </section>}
  </main>
}
