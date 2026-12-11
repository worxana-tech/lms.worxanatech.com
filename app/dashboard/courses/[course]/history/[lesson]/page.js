import Link from 'next/link'
import { notFound } from 'next/navigation'
import { dateTimeInIndia } from '../../../../../../lib/dates'
import { isRecordId, requireCourseStaff } from '../../../../../../lib/course-access'
import { pageNumber } from '../../../../../../lib/paging'
import { Paging } from '../../../../paging'
import { courseEditorUrl } from '../../../editor-links'

export default async function LessonHistory({ params, searchParams }) {
  const { course, lesson } = await params
  if (![course, lesson].every(isRecordId)) notFound()
  const { client } = await requireCourseStaff()
  const page = pageNumber((await searchParams).page)
  const offset = (page - 1) * 15
  const { data, error } = await client.from('lesson_revisions').select('id,actor_id,operation,recorded_at,content')
    .eq('course_id', course).eq('lesson_id', lesson).order('recorded_at', { ascending: false }).order('id').range(offset, offset + 15)
  if (error) throw new Error('Lesson revisions could not be loaded')
  if (!data.length && page === 1) notFound()
  const actorIds = [...new Set(data.map(row => row.actor_id).filter(Boolean))]
  const names = actorIds.length ? (await client.rpc('staff_people', { ids: actorIds })).data : []
  const actors = new Map(names?.map(actor => [actor.id, actor.full_name || actor.email]))
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href={courseEditorUrl(course)}>Back to lessons</Link></p>
    <h1>Lesson revision history</h1>
    <ol className="record-list">{data.slice(0, 15).map(row => <li key={row.id}>
      <details><summary>{row.content.title} · {row.operation === 'DELETE' ? 'Deleted draft' : row.content.archived_at ? 'Archived' : row.content.published ? 'Published' : 'Draft'} · {dateTimeInIndia(row.recorded_at)} IST</summary>
        <p>Edited by {row.actor_id ? (actors.get(row.actor_id) || row.actor_id) : 'Database setup'}</p>
        <p className="course-copy">{row.content.body || 'No lesson text in this version.'}</p>
        {row.content.drive_url && <p>Recording URL <code>{row.content.drive_url}</code></p>}
        {row.content.has_handout && <p>PDF version {row.content.handout_version || 'Original PDF'}</p>}
      </details>
    </li>)}</ol>
    <Paging path={`/dashboard/courses/${course}/history/${lesson}`} page={page} hasMore={data.length > 15} />
  </main>
}
