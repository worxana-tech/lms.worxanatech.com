import { dateInIndia } from '../../../lib/dates'
import { InviteLearner } from './invite'
import { PageHeading } from '../heading'
import { Suspense } from 'react'
import Form from 'next/form'
import Link from 'next/link'
import { isRecordId, requireCourseStaff } from '../../../lib/course-access'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'

export const metadata = { title: 'Learners' }

export default async function LearnersPage({ searchParams }) {
  const { client } = await requireCourseStaff()
  const query = await searchParams
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 254) : ''
  const course = isRecordId(query.course) ? query.course : null
  const page = pageNumber(query.page)
  const peopleRequest = client.rpc('workspace_people', { all_roles: false, search, page_offset: (page - 1) * 25, course }).then(result => result)
  const record = course ? await client.from('courses').select('title').eq('id', course).maybeSingle() : null
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Learners" title={record?.data?.title ? `Learners in ${record.data.title}` : 'Manage learners'} description="Check enrolments and recent learning activity."><InviteLearner /></PageHeading>
    <Form prefetch={false} className="panel staff-filter" action="/dashboard/learners">
      {course && <input type="hidden" name="course" value={course} />}
      <label>Search by name or email<input type="search" name="search" defaultValue={search} maxLength={254} /></label>
      <button className="button">Search</button>
      {course && <Link href="/dashboard/learners">All learners</Link>}
    </Form>
    <Suspense key={JSON.stringify([search, course, page])} fallback={<p className="notice" role="status" data-route-loading>Loading learners…</p>}>
      <LearnerResults peopleRequest={peopleRequest} search={search} course={course} page={page} />
    </Suspense>
  </main>
}

async function LearnerResults({ peopleRequest, search, course, page }) {
  const people = await peopleRequest
  return <>
    {people.error ? <p className="notice">Learners could not be loaded.</p> : people.data.length ?
      <ul className="record-list people-list">{people.data.slice(0, 25).map(person => <li key={person.id}>
        <span className="avatar" aria-hidden="true">{(person.full_name || person.email || '?').trim().charAt(0).toUpperCase()}</span>
        <div>
          <h2><Link href={`/dashboard/learners/${person.id}`}>{person.full_name || person.email || 'Learner account'}</Link></h2>
          {person.full_name && <p>{person.email}</p>}
          <p className="hint">{person.course_count} courses · {person.last_active ? "Last active " + dateInIndia(person.last_active) : "No activity yet"}</p>
        </div>
        <span className="course-state">{person.deactivated_at ? "Deactivated" : "Active"}</span>
      </li>)}</ul> : <p className="notice">No matching learners.</p>}
    <Paging path="/dashboard/learners" filters={{ search, course }} page={page} hasMore={(people.data?.length ?? 0) > 25} />
  </>
}
