import { dateTimeInIndia } from '../../../lib/dates'
import { PageHeading } from '../heading'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../lib/course-access'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'
import { formatInr } from '../../../lib/money'
import { AccountControls } from './account-controls'

const messages = {
  saved: 'Account role saved.',
  missing: 'No verified account matched that email address.',
  invalid: 'Check the email address and access level.',
  error: 'The role could not be changed. A second Super Admin must change your own role.',
  'status-saved': 'Account status saved.',
  'account-missing': 'No account matched that email address.',
  'status-error': 'The account status could not be changed. A second Super Admin must change your own status.',
}

const resources = {
  profiles: 'Account role',
  courses: 'Course',
  lessons: 'Lesson',
  course_quizzes: 'Quiz',
  quiz_questions: 'Quiz question',
  account_status: 'Account status',
  course_enrolments: 'Enrolment',
  bank_payment_events: 'Bank payment or refund',
  course_orders: 'Order status',
  course_price: 'Course price',
  lesson_handout: 'Lesson PDF',
  course_attendance: 'Attendance',
  course_certificate: 'Certificate',
  course_tax: 'Checkout tax rate (%)',
  learning_paths: 'Learning path',
  drive_sharing_removals: 'Drive sharing removal',
  manual_recovery: 'Manual password recovery',
}
const operations = { INSERT: 'Created', UPDATE: 'Updated', DELETE: 'Removed' }

export default async function AccessDesk({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  if (role !== 'super_admin') notFound()
  const query = await searchParams
  const { status } = query
  const log = query.view === 'log'
  const notice = typeof status === 'string' && Object.hasOwn(messages, status) ? messages[status] : null
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 254) : ''
  if (!log) {
    const accountPage = pageNumber(query.accounts)
    const { data } = await client.rpc('workspace_people', { search, page_offset: (accountPage - 1) * 25, course: null, all_roles: true })
    return <main id="main" className="shell workspace-page">
      <PageHeading section="Settings" title="Accounts" description="Find an account and manage its access." />
      {notice && <p className="notice" role="status">{notice}</p>}
      <AccountControls people={data} search={search} page={accountPage} />
    </main>
  }
  const page = pageNumber(query.page)
  const offset = (page - 1) * 25
  const { data, error } = await client.from('staff_audit_log')
    .select('id,actor_id,subject_id,resource,operation,recorded_at,changes')
    .order('recorded_at', { ascending: false }).order('id').range(offset, offset + 25)
  const ids = [...new Set(data?.flatMap(event => [event.actor_id,
    event.changes.learner,
    ...(['profiles', 'account_status', 'course_enrolments', 'course_attendance', 'manual_recovery'].includes(event.resource) ? [event.subject_id] : [])]).filter(Boolean))]
  const people = ids.length ? (await client.rpc('staff_people', { ids })).data ?? [] : []
  const names = new Map(people.map(person => [person.id, person.full_name || person.email]))
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Settings" title="Audit log" description="Review changes made by staff." />
      <section className="panel">
        <h2>Recent activity</h2>
        {error ? <p className="notice">Audit records could not be loaded.</p> : data.length > 0
          ? <ul className="audit-list">{data.slice(0, 25).map(event => <li key={event.id}>
            <strong>{operations[event.operation]} · {resources[event.resource] ?? event.resource}</strong>
            <p className="hint"><time dateTime={event.recorded_at}>{dateTimeInIndia(event.recorded_at)} IST</time></p>
            <details><summary>Change details</summary>
              <p>Record {names.get(event.subject_id) || <code>{event.subject_id}</code>}</p>
              <p>Actor {event.actor_id ? names.get(event.actor_id) || <code>{event.actor_id}</code> : 'Database operator'}</p>
              <p>{event.changes.fields?.join(', ')}</p>
              {event.changes.before != null && <p>Previous state <strong>{String(event.changes.before)}</strong></p>}
              {event.changes.after != null && <p>New state <strong>{String(event.changes.after)}</strong></p>}
              {event.changes.reason && <p>Reason {event.changes.reason}</p>}
              {event.changes.reference && <p>Bank reference {event.changes.reference}</p>}
              {event.changes.course && <p><Link href={`/dashboard/courses/${event.changes.course}`}>Review course</Link></p>}
              {event.resource === 'course_price' && <>
                <p>Previous price {event.changes.before_price_paise == null ? 'No price' : formatInr(event.changes.before_price_paise)}</p>
                <p>New price {event.changes.after_price_paise == null ? 'No price' : formatInr(event.changes.after_price_paise)}</p>
              </>}
              {event.resource === 'lesson_handout' && <>
                <p>Previous PDF {event.changes.before_version || 'None'}</p><p>New PDF version {event.changes.after_version}</p>
              </>}
              {event.changes.state && <p>{event.changes.state}</p>}
              {event.changes.learner && <p>Learner {names.get(event.changes.learner) || event.changes.learner}</p>}
            </details>
          </li>)}</ul> : <p className="notice">Staff changes will appear here.</p>}
      </section>
    <Paging filters={{ view: 'log' }} path="/dashboard/access" page={page} hasMore={(data?.length ?? 0) > 25} />
  </main>
}
