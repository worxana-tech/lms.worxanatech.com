import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../../../lib/dates'
import { pageNumber } from '../../../../../../lib/paging'
import { Paging } from '../../../../paging'

export default async function AttendanceRegister({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client } = await requireCourseStaff()
  const page = pageNumber((await searchParams).page)
  const offset = (page - 1) * 25
  const [session, register] = await Promise.all([
    client.from('lessons').select('title,session_starts_at').eq('course_id', course).eq('id', lesson).not('meet_url', 'is', null).maybeSingle(),
    client.from('course_attendance').select('learner_id,marked_at').eq('course_id', course).eq('lesson_id', lesson)
      .order('marked_at').order('learner_id').range(offset, offset + 25),
  ])
  if (!session.data) notFound()
  const rows = register.data?.slice(0, 25) ?? []
  const identity = rows.length ? await client.rpc('staff_people', { ids: rows.map(row => row.learner_id) }) : null
  const people = new Map(identity?.data?.map(person => [person.id, person]))
  return <main id="main" className="shell workspace-page">
    <p><Link href={`/dashboard/courses/${course}`}>Back to course editor</Link></p>
    <h1>Attendance register</h1>
    <p>{session.data.title}{session.data.session_starts_at && <> · {dateTimeInIndia(session.data.session_starts_at)} IST</>}</p>
    {register.error ? <p className="notice">Attendance could not be loaded.</p> : rows.length ?
      <ul className="record-list">{rows.map(row => {
        const person = people.get(row.learner_id)
        return <li key={row.learner_id}>
          <Link href={`/dashboard/learners/${row.learner_id}`}>{person?.full_name || person?.email || 'Learner record'}</Link>
          <p>Present · Marked {dateTimeInIndia(row.marked_at)} IST</p>
        </li>
      })}</ul> : <p className="notice">No attendance has been marked.</p>}
    <Paging path={`/dashboard/courses/${course}/attendance/${lesson}`} page={page} hasMore={(register.data?.length ?? 0) > 25} />
  </main>
}
