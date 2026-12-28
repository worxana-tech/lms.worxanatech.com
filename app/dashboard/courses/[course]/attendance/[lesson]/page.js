import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../../../lib/course-access'
import { dateTimeInIndia } from '../../../../../../lib/dates'
import { pageNumber } from '../../../../../../lib/paging'
import { Paging } from '../../../../paging'
import { saveAttendance } from '../../../actions'
import { AttendanceForm, StudioNotice } from '../../../forms'
import { courseEditorUrl } from '../../../editor-links'

export default async function AttendanceRegister({ params, searchParams }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) notFound()
  const { client } = await requireCourseStaff()
  const { page: rawPage, status } = await searchParams
  const page = pageNumber(rawPage)
  const offset = (page - 1) * 25
  const [session, register] = await Promise.all([
    client.from('lessons').select('title,session_starts_at,published').eq('course_id', course).eq('id', lesson).not('meet_url', 'is', null).maybeSingle(),
    client.rpc('course_attendance_roster', { course, lesson }).order('learner_id').range(offset, offset + 25),
  ])
  if (!session.data) notFound()
  const rows = register.data?.slice(0, 25) ?? []
  const identity = rows.length ? await client.rpc('staff_people', { ids: rows.map(row => row.learner_id) }) : null
  const people = new Map(identity?.data?.map(person => [person.id, person]))
  const canMark = session.data.published && (!session.data.session_starts_at || Date.parse(session.data.session_starts_at) <= Date.now())
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href={courseEditorUrl(course, { view: 'classes', part: 'attendance' })}>Back to attendance</Link></p>
    <h1>Attendance register</h1>
    <p>{session.data.title}{session.data.session_starts_at && <> · {dateTimeInIndia(session.data.session_starts_at)} IST</>}</p>
    {status === 'saved' && <p className="notice" role="status">Attendance saved.</p>}
    {status === 'invalid' && <p className="notice" role="status">Attendance could not be saved. Corrections require a reason and the session must have started.</p>}
    <StudioNotice status={status === 'attendance-saved' || status === 'attendance-error' ? status : null} />
    {canMark && <details className="panel editor-panel"><summary>Record attendance by email</summary>
      <AttendanceForm course={course} lesson={lesson} />
    </details>}
    {register.error ? <p className="notice">Attendance could not be loaded.</p> : rows.length ?
      <ul className="record-list">{rows.map(row => {
        const person = people.get(row.learner_id)
        return <li key={row.learner_id}>
          <Link href={`/dashboard/learners/${row.learner_id}`}>{person?.full_name || person?.email || 'Learner record'}</Link>
          <p>{row.present == null ? 'Not marked' : `${row.present ? 'Present' : 'Absent'} · Marked ${dateTimeInIndia(row.marked_at)} IST`}</p>
          {canMark && <form action={saveAttendance.bind(null, course, lesson, row.learner_id)}>
            <label>Attendance<select name="attendance" required defaultValue={row.present == null ? '' : row.present ? 'present' : 'absent'}>
              <option value="" disabled>Select attendance</option><option value="present">Present</option><option value="absent">Absent</option>
            </select></label>
            <label>Reason for a correction<input name="reason" maxLength={500} /></label>
            <button className="button">Save attendance</button>
          </form>}
        </li>
      })}</ul> : <p className="notice">No learners appear in this register.</p>}
    <Paging path={`/dashboard/courses/${course}/attendance/${lesson}`} page={page} hasMore={(register.data?.length ?? 0) > 25} />
  </main>
}
