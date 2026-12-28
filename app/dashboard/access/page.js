import { dateTimeInIndia } from '../../../lib/dates'
import { PageHeading } from '../heading'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../lib/course-access'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'
import { formatInr } from '../../../lib/money'
import { AccountList } from './account-controls'

const messages = { saved: 'Account role saved.', 'status-saved': 'Account status saved.' }
const logSize = 20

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

export async function generateMetadata({ searchParams }) {
  return { title: (await searchParams).view === 'log' ? 'Audit log' : 'Accounts' }
}

export default async function AccessDesk({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  if (role !== 'super_admin') notFound()
  const query = await searchParams
  if (query.view === 'log') return <AuditLog client={client} page={pageNumber(query.page)} />
  const notice = typeof query.status === 'string' && Object.hasOwn(messages, query.status) ? messages[query.status] : null
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 254) : ''
  const page = pageNumber(query.accounts)
  const { data: people } = await client.rpc('workspace_people', { search, page_offset: (page - 1) * 25, course: null, all_roles: true })
  const shown = people?.slice(0, 25)
  const open = shown?.find(person => person.id === query.account)?.id
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Settings" title="Accounts" description="Open an account to manage its access." />
    {notice && !open && <p className="notice" role="status">{notice}</p>}
    <section className="panel" aria-label="Accounts">
      <form action="/dashboard/access"><label>Search by name, email or role<input type="search" name="search" defaultValue={search} maxLength={254} /></label></form>
      {!shown ? <p className="notice">Accounts could not be loaded. Reload the page.</p>
        : shown.length ? <AccountList people={shown} search={search} page={page} open={open} notice={notice} />
        : <div><p>No matching accounts.</p><Link className="button secondary" href="/dashboard/access">Show all accounts</Link></div>}
    </section>
    <Paging path="/dashboard/access" filters={{ search }} page={page} hasMore={people?.length > 25} name="accounts" />
  </main>
}

async function AuditLog({ client, page }) {
  const offset = (page - 1) * logSize
  const { data, error } = await client.from('staff_audit_log')
    .select('id,actor_id,subject_id,resource,operation,recorded_at,changes')
    .order('recorded_at', { ascending: false }).order('id').range(offset, offset + logSize)
  const events = data?.slice(0, logSize) ?? []
  const ids = [...new Set(events.flatMap(event => [event.actor_id,
    event.changes.learner,
    ...(['profiles', 'account_status', 'course_enrolments', 'course_attendance', 'manual_recovery'].includes(event.resource) ? [event.subject_id] : [])]).filter(Boolean))]
  const people = ids.length ? (await client.rpc('staff_people', { ids })).data ?? [] : []
  const names = new Map(people.map(person => [person.id, person.full_name || person.email]))
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Settings" title="Audit log" description="Changes made by staff, newest first. Open one for its details." />
    <section className="panel" aria-label="Recent activity">
      {error ? <p className="notice">Audit records could not be loaded. Reload the page.</p> : events.length
        ? <ul className="audit-list">{events.map(event => <AuditEvent key={event.id} event={event} names={names} />)}</ul>
        : page > 1 ? <div><p>No more changes.</p><Link className="button secondary" href="/dashboard/access?view=log">Show the newest</Link></div>
        : <p className="notice">Staff changes will appear here.</p>}
    </section>
    <Paging filters={{ view: 'log' }} path="/dashboard/access" page={page} hasMore={(data?.length ?? 0) > logSize} />
  </main>
}

function AuditEvent({ event, names }) {
  const { changes } = event
  const actor = event.actor_id ? names.get(event.actor_id) : 'Database operator'
  return <li><details>
    <summary>
      <time dateTime={event.recorded_at}>{dateTimeInIndia(event.recorded_at)} IST</time>
      <span>{actor || 'Unknown account'}</span>
      <strong>{operations[event.operation]} · {resources[event.resource] ?? event.resource}</strong>
    </summary>
    <p>Record {names.get(event.subject_id) || <code>{event.subject_id}</code>}</p>
    <p>Actor {actor || <code>{event.actor_id}</code>}</p>
    <p>{changes.fields?.join(', ')}</p>
    {changes.before != null && <p>Previous state <strong>{String(changes.before)}</strong></p>}
    {changes.after != null && <p>New state <strong>{String(changes.after)}</strong></p>}
    {changes.reason && <p>Reason {changes.reason}</p>}
    {changes.reference && <p>Bank reference {changes.reference}</p>}
    {changes.course && <p><Link href={`/dashboard/courses/${changes.course}`}>Review course</Link></p>}
    {event.resource === 'course_price' && <>
      <p>Previous price {changes.before_price_paise == null ? 'No price' : formatInr(changes.before_price_paise)}</p>
      <p>New price {changes.after_price_paise == null ? 'No price' : formatInr(changes.after_price_paise)}</p>
    </>}
    {event.resource === 'lesson_handout' && <>
      <p>Previous PDF {changes.before_version || 'None'}</p><p>New PDF version {changes.after_version}</p>
    </>}
    {changes.state && <p>{changes.state}</p>}
    {changes.learner && <p>Learner {names.get(changes.learner) || changes.learner}</p>}
  </details></li>
}
