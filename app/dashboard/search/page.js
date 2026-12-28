import Form from 'next/form'
import Link from 'next/link'
import { Suspense } from 'react'
import { requireCourseStaff } from '../../../lib/course-access'
import { courseStates } from '../../../lib/course-state'
import { dateInIndia } from '../../../lib/dates'
import { financeFilters } from '../../../lib/finance'
import { formatInr, orderDisplayStatus } from '../../../lib/money'
import { PageHeading } from '../heading'

const SHOWN = 5

// Each group fails on its own, so one problem never hides the other results.
async function group(title, href, request, row) {
  try {
    const { data, error } = await request
    if (error || !data) return { title, failed: true }
    return { title, href, more: data.length > SHOWN, rows: data.slice(0, SHOWN).map(row) }
  } catch { return { title, failed: true } }
}

// Courses may share a title, so each row says enough to tell them apart.
async function findCourses(client, search) {
  const [found, stats] = await Promise.all([
    client.from('courses').select('id,title,status,category').ilike('title', '%' + search.replace(/[\\%_]/g, '\\$&') + '%')
      .order('title').order('id').limit(SHOWN + 1),
    client.rpc('workspace_course_stats'),
  ])
  if (found.error) return found
  const facts = new Map(stats.data?.map(row => [row.course_id, row]))
  const rows = found.data.map(course => {
    const { learner_count: learners, lesson_count: lessons, edited_at: edited } = facts.get(course.id) ?? {}
    return { ...course, note: [courseStates[course.status], course.category,
      learners !== undefined && `${learners} ${learners === 1 ? 'learner' : 'learners'}`,
      lessons !== undefined && `${lessons} ${lessons === 1 ? 'lesson' : 'lessons'}`,
      edited && 'Edited ' + dateInIndia(edited)].filter(Boolean).join(' · ') }
  })
  return { data: rows }
}

async function Results({ client, role, search }) {
  const text = encodeURIComponent(search)
  const requests = [
    group('Courses', '/dashboard/courses?search=' + text,
      findCourses(client, search),
      course => ({ id: course.id, href: '/dashboard/courses/' + course.id, name: course.title, note: course.note })),
    group('Learners', '/dashboard/learners?search=' + text,
      client.rpc('workspace_people', { all_roles: false, search, page_offset: 0, course: null }),
      person => ({ id: person.id, href: '/dashboard/learners/' + person.id, name: person.full_name || person.email || 'Learner account',
        note: person.full_name ? person.email : null })),
  ]
  if (role === 'super_admin') requests.push(group('Payments', '/dashboard/orders?candidate=' + text,
    client.rpc('finance_checkout_orders', financeFilters({ candidate: search }).args)
      .order('placed_at', { ascending: false }).order('id').limit(SHOWN + 1),
    order => ({ id: order.id, href: '/dashboard/orders/' + order.id, name: order.item_title || order.course_title || 'Course order',
      note: [order.learner_name || order.learner_email, orderDisplayStatus(order), formatInr(order.amount_paise), dateInIndia(order.placed_at)].filter(Boolean).join(' · ') })))
  const groups = await Promise.all(requests)
  const found = groups.filter(item => item.rows?.length > 0)
  const failed = groups.filter(item => item.failed)
  return <>
    {found.map(item => <section className="panel search-group" key={item.title} aria-label={item.title}>
      <div className="section-heading"><h2>{item.title}</h2>
        {item.more && <Link href={item.href} aria-label={`See all ${item.title.toLowerCase()}`}>See all</Link>}</div>
      <ul className="dashboard-list">{item.rows.map(row => <li key={row.id}><div>
        <Link href={row.href}>{row.name}</Link>{row.note && <p>{row.note}</p>}
      </div></li>)}</ul>
    </section>)}
    {failed.map(item => <p className="notice" role="status" key={item.title}>{item.title} could not be searched. Try again in a moment.</p>)}
    {found.length === 0 && failed.length === 0 && <p className="notice" role="status">Nothing matches “{search}”.</p>}
  </>
}

export default async function SearchPage({ searchParams }) {
  const { client, role } = await requireCourseStaff()
  const { search: input } = await searchParams
  const search = typeof input === 'string' ? input.trim().slice(0, 120) : ''
  const what = role === 'super_admin' ? 'courses, learners and payments' : 'courses and learners'
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Workspace" title="Search" description={`Find ${what}.`} />
    <Form prefetch={false} className="panel staff-filter" action="/dashboard/search">
      <label>Search by title, name or email<input key={search} type="search" name="search" defaultValue={search} maxLength={120} /></label>
      <button className="button">Search</button>
    </Form>
    {search.length < 2 ? <p className="notice" role="status">Type at least 2 characters to search.</p>
      : <Suspense key={search} fallback={<p className="notice" role="status" data-route-loading>Searching…</p>}>
        <Results client={client} role={role} search={search} />
      </Suspense>}
  </main>
}
