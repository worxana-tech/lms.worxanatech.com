import Link from 'next/link'
import { requireSuperAdmin } from '../../../lib/course-access'
import { dateTimeInIndia } from '../../../lib/dates'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'
import { markDriveSharingRemoved } from './actions'

const path = '/dashboard/drive-sharing'
const messages = {
  saved: 'Drive sharing marked as removed.',
  stale: 'This item is no longer pending. The list has been refreshed.',
  error: 'The change could not be saved. Please try again.',
}

export default async function DriveSharing({ searchParams }) {
  const { client } = await requireSuperAdmin()
  const query = await searchParams
  const page = pageNumber(query.page)
  const limit = 25
  const offset = (page - 1) * limit
  const { data, error } = await client.rpc('drive_sharing_to_remove').order('ended_at', { ascending: false })
    .order('learner_id').order('recording_key').range(offset, offset + limit)
  const notice = typeof query.status === 'string' && Object.hasOwn(messages, query.status) ? messages[query.status] : ''

  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href="/dashboard">Dashboard</Link></p>
    <h1>Drive sharing to remove</h1>
    <p>Remove the learner’s access in Google Drive, then mark the item as removed here.</p>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error ? <p className="notice" role="alert">The Drive sharing list could not be loaded.</p>
      : data.length ? <ul className="order-list" aria-label="Drive sharing to remove">
        {data.slice(0, limit).map(row => <li className="panel" key={`${row.learner_id}/${row.recording_key}`}>
          <h2>{row.lesson_title}</h2>
          <p>{row.course_title}</p>
          <p>{row.learner_name ? <>{row.learner_name} · </> : null}<strong>{row.learner_email}</strong></p>
          <p>{row.end_reason} · <time dateTime={row.ended_at}>{dateTimeInIndia(row.ended_at)} IST</time></p>
          <div className="account-links">
            <a href={row.recording_url} target="_blank" rel="noreferrer">Open in Google Drive</a>
            <form action={markDriveSharingRemoved.bind(null, row.learner_id, row.recording_key, row.ended_at)}>
              <button className="button">Mark as removed</button>
            </form>
          </div>
        </li>)}
      </ul> : <p className="notice">There are no Drive sharing removals on this page.</p>}
    <Paging path={path} page={page} hasMore={(data?.length ?? 0) > limit} />
  </main>
}
