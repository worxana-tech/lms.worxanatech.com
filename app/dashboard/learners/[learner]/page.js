import { DateField } from '../../../date-field'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'
import { manageLearner } from '../actions'

const messages = {
  saved: 'Change saved.',
  invalid: 'Select a course and enter a reason where required.',
  ineligible: 'The learner does not yet meet the certificate requirements.',
  error: 'The change could not be saved. Check the learner and course access rules.',
}

function RecordList({ title, error, rows, children }) {
  return <section className="panel">
    <h2>{title}</h2>
    {error ? <p className="notice">Records could not be loaded.</p> : rows?.length ? <ul>{children}</ul> : <p>No records yet.</p>}
  </section>
}

function CourseField({ courses }) {
  return <label>Course<select name="course" required defaultValue="">
    <option value="" disabled>Select a course</option>
    {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
  </select></label>
}

export default async function LearnerDetail({ params, searchParams }) {
  const { learner } = await params
  if (!isRecordId(learner)) notFound()
  const { client, role, user } = await requireCourseStaff()
  const { data: people, error } = await client.rpc('staff_people', { ids: [learner] })
  if (error) throw new Error('Learner record could not load')
  const person = people[0]
  if (!person) notFound()
  const finance = role === 'super_admin'
  const [enrolments, progress, attempts, certificates, attendance, courses, restorable, pastAccess] = await Promise.all([
    client.from('course_enrolments').select('granted_at,revoked_at,expires_at,courses(id,title,status)').eq('learner_id', learner).order('granted_at', { ascending: false }),
    client.from('lesson_progress').select('lesson_id,completed_at,viewed_at,lessons(title,courses(title))').eq('learner_id', learner).order('viewed_at', { ascending: false }).limit(30),
    client.from('quiz_attempts').select('id,course_id,correct_count,question_count,passed,submitted_at,score,max_score,status,course_quizzes(title)').eq('learner_id', learner).order('submitted_at', { ascending: false }).limit(30),
    client.from('course_certificates').select('id,course_title,issued_at,revoked_at').eq('learner_id', learner).order('issued_at', { ascending: false }).limit(30),
    client.from('course_attendance').select('lesson_id,marked_at,present,lessons(title,courses(title))').eq('learner_id', learner).order('marked_at', { ascending: false }).limit(30),
    finance ? client.from('courses').select('id,title').eq('status', 'published').order('title') : null,
    finance ? client.rpc('staff_restorable_courses', { learner }) : null,
    finance ? client.from('course_access_history').select('id,granted_at,expires_at,source_order_id,courses(title)')
      .eq('learner_id', learner).order('granted_at', { ascending: false }).limit(30) : null,
  ])
  const { result } = await searchParams
  const notice = typeof result === 'string' && Object.hasOwn(messages, result) ? messages[result] : ''
  const eligibleCourses = courses?.data ?? []
  const activeCourses = (enrolments.data ?? []).filter(row => !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > Date.now()) && row.courses?.status === 'published').map(row => row.courses)
  const restorableCourses = new Set(restorable?.data?.map(row => row.course_id))
  const titles = new Map((enrolments.data ?? []).filter(row => row.courses).map(row => [row.courses.id, row.courses.title]))
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href="/dashboard/learners">Back to learners</Link></p>
    <h1>{person.full_name || person.email || 'Learner account'}</h1>
    {person.full_name && <p>{person.email}</p>}
    <p>{person.deactivated_at ? 'Account deactivated' : 'Account active'}</p>
    {finance && !person.deactivated_at && <p><Link href={`/dashboard/commerce?learner=${learner}#create-coupon`}>Issue a reward coupon</Link></p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="workspace-columns">
      <RecordList title="Enrolments" error={enrolments.error} rows={enrolments.data}>
        {enrolments.data?.map(row => <li key={row.courses.id}>
          <strong>{row.courses.title}</strong>
          <p className="hint">{row.revoked_at ? `Revoked ${dateTimeInIndia(row.revoked_at)}` : `Granted ${dateTimeInIndia(row.granted_at)}`}</p>
          {!row.revoked_at && row.expires_at && <p>Access ends {dateTimeInIndia(row.expires_at)} IST</p>}
          {finance && !row.revoked_at && <details><summary>Change access expiry</summary>
            <form action={manageLearner.bind(null, learner, 'expiry')}>
              <input type="hidden" name="course" value={row.courses.id} />
              <DateField label="Last day of access (IST)" name="expiry" defaultValue={indiaLocalInput(row.expires_at).slice(0, 10)} />
              <p className="hint">Leave the date empty for access without an expiry date.</p>
              <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
              <button className="button">Save access expiry</button>
            </form>
          </details>}
          {finance && !row.revoked_at && <details><summary>Revoke course access</summary>
            <form action={manageLearner.bind(null, learner, 'revoke')}>
              <input type="hidden" name="course" value={row.courses.id} />
              <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
              <button className="button">Revoke access</button>
            </form>
          </details>}
          {finance && !person.deactivated_at && row.revoked_at && restorableCourses.has(row.courses.id) && <details>
            <summary>Restore paid access</summary>
            <form action={manageLearner.bind(null, learner, 'restore')}>
              <input type="hidden" name="course" value={row.courses.id} />
              <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
              <button className="button">Restore access</button>
            </form>
          </details>}
        </li>)}
      </RecordList>
      {finance && <RecordList title="Previous access periods" error={pastAccess.error} rows={pastAccess.data}>
        {pastAccess.data?.map(row => <li key={row.id}>{row.courses?.title} · {dateTimeInIndia(row.granted_at)} IST
          {row.expires_at && <> to {dateTimeInIndia(row.expires_at)} IST</>}
          {row.source_order_id && <> · <Link href={`/dashboard/orders/${row.source_order_id}`}>View order</Link></>}</li>)}
      </RecordList>}
      {!person.deactivated_at && eligibleCourses.length > 0 && <section className="panel">
        <h2>Grant course access</h2>
        <form action={manageLearner.bind(null, learner, 'grant')}>
          <CourseField courses={eligibleCourses} />
          <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">Grant access</button>
        </form>
      </section>}
      <RecordList title="Recent lesson progress" error={progress.error} rows={progress.data}>
        {progress.data?.map(row => <li key={row.lesson_id}>{row.lessons?.courses?.title} · {row.lessons?.title} · {row.completed_at ? 'Completed' : 'Viewed'}</li>)}
      </RecordList>
      <RecordList title="Recent quiz attempts" error={attempts.error} rows={attempts.data}>
        {attempts.data?.map(row => <li key={row.id}>{titles.get(row.course_id) ?? 'Course'} · {row.course_quizzes?.title ?? 'Quiz'} · {row.max_score
          ? `${Number(row.score)}/${Number(row.max_score)} marks` : `${row.correct_count}/${row.question_count}`} · {row.status === 'pending_review'
          ? 'Waiting for marking' : row.passed === true ? 'Passed' : row.passed === false ? 'Did not pass' : 'Submitted'}</li>)}
      </RecordList>
      <RecordList title="Recent attendance" error={attendance.error} rows={attendance.data}>
        {attendance.data?.map(row => <li key={row.lesson_id}>{row.lessons?.courses?.title} · {row.lessons?.title} · {row.present ? 'Present' : 'Absent'} · {dateTimeInIndia(row.marked_at)}</li>)}
      </RecordList>
      <section className="panel">
        <h2>Certificates</h2>
        {certificates.error ? <p className="notice">Certificates could not be loaded.</p> :
          <ul>{certificates.data.map(row => <li key={row.id}>
            <Link href={`/dashboard/certificates/${row.id}`}>{row.course_title}</Link>{row.revoked_at && ' · Revoked'}
          </li>)}</ul>}
        {finance && !person.deactivated_at && activeCourses.length > 0 && <form action={manageLearner.bind(null, learner, 'issue')}>
          <CourseField courses={activeCourses} /><button className="button">Issue certificate if eligible</button>
        </form>}
      </section>
      {role === 'super_admin' && user.id !== learner && <section className="panel">
        <h2>{person.deactivated_at ? 'Reactivate' : 'Deactivate'} account</h2>
        <form action={manageLearner.bind(null, learner, person.deactivated_at ? 'activate' : 'deactivate')}>
          <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">{person.deactivated_at ? 'Reactivate' : 'Deactivate'} account</button>
        </form>
      </section>}
    </div>
  </main>
}
