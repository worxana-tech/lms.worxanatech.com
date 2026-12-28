import { cache } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DateField } from '../../../date-field'
import { getAccountSession, isRecordId, requireCourseStaff } from '../../../../lib/course-access'
import { dateInIndia, dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'
import { StaffForm } from '../../staff-form'
import { manageLearner } from '../actions'

const LATEST = 30
const FIRST = 6
const tabs = [['courses', 'Courses'], ['activity', 'Lessons and quizzes'], ['attendance', 'Attendance'], ['account', 'Certificates and account']]
// Old links may still carry these; new failures show inside the form that caused them.
const messages = {
  saved: 'Change saved.',
  invalid: 'Select a course and enter a reason where required.',
  ineligible: 'The learner does not yet meet the certificate requirements.',
  error: 'The change could not be saved. Check the learner and course access rules.',
}
const loadPerson = cache(async learner => {
  if (!isRecordId(learner)) return null
  const { client, role } = await getAccountSession()
  if (!['admin', 'super_admin'].includes(role)) return null
  const { data, error } = await client.rpc('staff_people', { ids: [learner] })
  if (error) throw new Error('Learner record could not load')
  return data[0] ?? null
})
const nameOf = person => person.full_name || person.email || 'Learner account'
const isActive = row => !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > Date.now()) && row.courses?.status === 'published'
const attemptResult = row => row.status === 'pending_review' ? 'Waiting for marking' : row.passed === true ? 'Passed' : row.passed === false ? 'Did not pass' : 'Submitted'

export async function generateMetadata({ params }) {
  const person = await loadPerson((await params).learner)
  return { title: person ? nameOf(person) + ' · Learners' : 'Page not found' }
}

export default async function LearnerDetail({ params, searchParams }) {
  const { learner } = await params
  const { client, role, user } = await requireCourseStaff()
  const { result, tab: asked } = await searchParams
  const tab = tabs.some(([key]) => key === asked) ? asked : 'courses'
  const finance = role === 'super_admin'
  // The name and summary show on every tab; each tab then loads only its own lists.
  const [person, enrolments, finished, lastQuiz, lastClass, view] = await Promise.all([
    loadPerson(learner),
    client.from('course_enrolments').select('granted_at,revoked_at,expires_at,courses(id,title,status)').eq('learner_id', learner).order('granted_at', { ascending: false }),
    client.from('lesson_progress').select('lesson_id', { count: 'exact', head: true }).eq('learner_id', learner).not('completed_at', 'is', null),
    client.from('quiz_attempts').select('passed,status,submitted_at,course_quizzes(title)').eq('learner_id', learner).order('submitted_at', { ascending: false }).limit(1),
    client.from('course_attendance').select('marked_at,lessons(title)').eq('learner_id', learner).eq('present', true).order('marked_at', { ascending: false }).limit(1),
    loadTab(client, tab, learner, finance),
  ])
  if (!person) notFound()
  const notice = typeof result === 'string' && Object.hasOwn(messages, result) ? messages[result] : ''
  const active = (enrolments.data ?? []).filter(isActive).map(row => row.courses)
  const quiz = lastQuiz.data?.[0]
  const attended = lastClass.data?.[0]
  const base = `/dashboard/learners/${learner}`
  const props = { ...view, person, learner, finance, enrolments, active }
  return <main id="main" className="shell workspace-page learner-page">
    <p className="crumbs"><Link href="/dashboard/learners">Back to learners</Link></p>
    <header className="editor-title">
      <h1 title={nameOf(person)}>{nameOf(person)}</h1>
      <span className="quiz-chip" data-tone={person.deactivated_at ? 'muted' : 'good'}>{person.deactivated_at ? 'Account deactivated' : 'Account active'}</span>
    </header>
    {person.full_name && <p className="learner-email">{person.email}</p>}
    <dl className="learner-summary">
      <div><dt>Active courses</dt><dd>{enrolments.error ? 'Could not be loaded' : active.length}</dd></div>
      <div><dt>Lessons finished</dt><dd>{finished.error ? 'Could not be loaded' : finished.count}</dd></div>
      <div><dt>Last quiz</dt><dd>{lastQuiz.error ? 'Could not be loaded' : quiz ? <>{quiz.course_quizzes?.title ?? 'Quiz'} <small>{attemptResult(quiz)} · {dateInIndia(quiz.submitted_at)}</small></> : 'None yet'}</dd></div>
      <div><dt>Last class attended</dt><dd>{lastClass.error ? 'Could not be loaded' : attended ? <>{attended.lessons?.title ?? 'Class'} <small>{dateInIndia(attended.marked_at)}</small></> : 'None yet'}</dd></div>
    </dl>
    <nav className="quiz-tabs" aria-label="Learner sections">
      {tabs.map(([key, label]) => <Link key={key} prefetch={false} href={key === 'courses' ? base : `${base}?tab=${key}`} aria-current={tab === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {notice && <p className="notice" role="status">{notice}</p>}
    {tab === 'courses' && <CoursesTab {...props} />}
    {tab === 'activity' && <ActivityTab {...props} />}
    {tab === 'attendance' && <RecordList title="Attendance" list={view.attendance} empty="No attendance marked yet.">
      {row => <li key={row.lesson_id}><strong>{row.lessons?.title}</strong>
        <p className="hint">{row.lessons?.courses?.title} · {row.present ? 'Present' : 'Absent'} · {dateTimeInIndia(row.marked_at)}</p></li>}
    </RecordList>}
    {tab === 'account' && <AccountTab {...props} own={user.id === learner} />}
  </main>
}

async function loadTab(client, tab, learner, finance) {
  if (!isRecordId(learner)) return {}
  if (tab === 'courses') {
    if (!finance) return {}
    const [courses, restorable, pastAccess] = await Promise.all([
      client.from('courses').select('id,title').eq('status', 'published').order('title'),
      client.rpc('staff_restorable_courses', { learner }),
      client.from('course_access_history').select('id,granted_at,expires_at,source_order_id,courses(title)').eq('learner_id', learner).order('granted_at', { ascending: false }).limit(LATEST),
    ])
    return { courses, restorable, pastAccess }
  }
  if (tab === 'activity') {
    const [progress, attempts] = await Promise.all([
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at,lessons(title,courses(title))').eq('learner_id', learner).order('viewed_at', { ascending: false }).limit(LATEST),
      client.from('quiz_attempts').select('id,course_id,correct_count,question_count,passed,submitted_at,score,max_score,status,course_quizzes(title)').eq('learner_id', learner).order('submitted_at', { ascending: false }).limit(LATEST),
    ])
    return { progress, attempts }
  }
  if (tab === 'attendance') return { attendance: await client.from('course_attendance').select('lesson_id,marked_at,present,lessons(title,courses(title))').eq('learner_id', learner).order('marked_at', { ascending: false }).limit(LATEST) }
  return { certificates: await client.from('course_certificates').select('id,course_title,issued_at,revoked_at').eq('learner_id', learner).order('issued_at', { ascending: false }).limit(LATEST) }
}

function RecordList({ title, list, empty, children }) {
  return <section className="panel">
    <h2>{title}</h2>
    {list.data?.length === LATEST && <p className="hint">Latest {LATEST}</p>}
    {list.error ? <p className="notice">Records could not be loaded.</p> : list.data.length ? <>
      <ul className="learner-rows">{list.data.slice(0, FIRST).map(children)}</ul>
      {list.data.length > FIRST && <details className="row-more">
        <summary>Show {list.data.length - FIRST} more</summary>
        <ul className="learner-rows">{list.data.slice(FIRST).map(children)}</ul>
      </details>}
    </> : <p>{empty}</p>}
  </section>
}

function CourseField({ courses }) {
  return <label>Course<select name="course" required defaultValue="">
    <option value="" disabled>Select a course</option>
    {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
  </select></label>
}

const Reason = () => <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>

function CoursesTab({ person, learner, finance, enrolments, courses, restorable, pastAccess }) {
  const restorableCourses = new Set(restorable?.data?.map(row => row.course_id))
  return <>
    <RecordList title="Enrolments" list={enrolments} empty={finance && !person.deactivated_at ? 'No courses yet. Give access below.' : 'No courses yet.'}>
      {row => {
        const restore = row.revoked_at && !person.deactivated_at && restorableCourses.has(row.courses.id)
        const course = <input type="hidden" name="course" value={row.courses.id} />
        return <li key={row.courses.id}>
          <strong>{row.courses.title}</strong>
          <p className="hint">{row.revoked_at ? `Revoked ${dateTimeInIndia(row.revoked_at)}` : `Granted ${dateTimeInIndia(row.granted_at)}`}
            {!row.revoked_at && row.expires_at && ` · Access ends ${dateTimeInIndia(row.expires_at)} IST`}</p>
          {finance && (!row.revoked_at || restore) && <details className="row-more">
            <summary aria-label={'More for ' + row.courses.title}>More</summary>
            {!row.revoked_at && <>
              <section>
                <h3>Change access expiry</h3>
                <StaffForm action={manageLearner.bind(null, learner, 'expiry')}>{course}
                  <DateField label="Last day of access (IST)" name="expiry" defaultValue={indiaLocalInput(row.expires_at).slice(0, 10)} />
                  <p className="hint">Leave the date empty for access without an expiry date.</p>
                  <Reason /><button className="button">Save access expiry</button>
                </StaffForm>
              </section>
              <section>
                <h3>Revoke course access</h3>
                <StaffForm action={manageLearner.bind(null, learner, 'revoke')}>{course}
                  <Reason /><button className="button danger">Revoke access</button>
                </StaffForm>
              </section>
            </>}
            {restore && <section>
              <h3>Restore paid access</h3>
              <StaffForm action={manageLearner.bind(null, learner, 'restore')}>{course}
                <Reason /><button className="button">Restore access</button>
              </StaffForm>
            </section>}
          </details>}
        </li>
      }}
    </RecordList>
    {finance && !person.deactivated_at && courses.data?.length > 0 && <details className="panel quiz-more settings-copy" open={enrolments.data?.length === 0}>
      <summary>Grant course access</summary>
      <StaffForm action={manageLearner.bind(null, learner, 'grant')}>
        <CourseField courses={courses.data} /><Reason /><button className="button">Grant access</button>
      </StaffForm>
    </details>}
    {finance && (pastAccess.error || pastAccess.data.length > 0) && <RecordList title="Previous access periods" list={pastAccess}>
      {row => <li key={row.id}><strong>{row.courses?.title}</strong>
        <p className="hint">{dateTimeInIndia(row.granted_at)} IST{row.expires_at && <> to {dateTimeInIndia(row.expires_at)} IST</>}
          {row.source_order_id && <> · <Link href={`/dashboard/orders/${row.source_order_id}`}>View order</Link></>}</p></li>}
    </RecordList>}
  </>
}

function ActivityTab({ enrolments, progress, attempts }) {
  const titles = new Map((enrolments.data ?? []).filter(row => row.courses).map(row => [row.courses.id, row.courses.title]))
  return <div className="workspace-columns">
    <RecordList title="Recent quiz attempts" list={attempts} empty="No quiz attempts yet.">
      {row => <li key={row.id}><strong>{row.course_quizzes?.title ?? 'Quiz'}</strong>
        <p className="hint">{titles.get(row.course_id) ?? 'Course'} · {row.max_score ? `${Number(row.score)}/${Number(row.max_score)} marks` : `${row.correct_count}/${row.question_count}`} · {attemptResult(row)}</p></li>}
    </RecordList>
    <RecordList title="Recent lesson progress" list={progress} empty="No lessons opened yet.">
      {row => <li key={row.lesson_id}><strong>{row.lessons?.title}</strong>
        <p className="hint">{row.lessons?.courses?.title} · {row.completed_at ? 'Completed' : 'Viewed'}</p></li>}
    </RecordList>
  </div>
}

function AccountTab({ person, learner, finance, active, certificates, own }) {
  const change = person.deactivated_at ? 'Reactivate' : 'Deactivate'
  return <>
    <RecordList title="Certificates" list={certificates} empty="No certificates yet.">
      {row => <li key={row.id}><Link href={`/dashboard/certificates/${row.id}`}>{row.course_title}</Link>
        <p className="hint">Issued {dateInIndia(row.issued_at)}{row.revoked_at && ' · Revoked'}</p></li>}
    </RecordList>
    {finance && !person.deactivated_at && <section className="panel">
      <h2>Certificate or reward</h2>
      {active.length > 0 && <StaffForm className="learner-issue" action={manageLearner.bind(null, learner, 'issue')}>
        <CourseField courses={active} /><button className="button">Issue certificate if eligible</button>
      </StaffForm>}
      <p><Link href={`/dashboard/commerce?learner=${learner}#create-coupon`}>Issue a reward coupon</Link></p>
    </section>}
    {finance && !own && <details className="panel quiz-more settings-copy">
      <summary>{change} account</summary>
      <StaffForm action={manageLearner.bind(null, learner, person.deactivated_at ? 'activate' : 'deactivate')}>
        <Reason /><button className={person.deactivated_at ? 'button' : 'button danger'}>{change} account</button>
      </StaffForm>
    </details>}
  </>
}
