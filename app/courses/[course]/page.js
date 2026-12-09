import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { joinCourse, openLesson } from './actions'
import { startOrder } from '../../dashboard/orders/actions'
import { formatInr } from '../../../lib/money'
import { claimCertificate } from './quiz/actions'

export default async function CoursePage({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const client = await sessionClient()
  if (!client) notFound()

  const { data: record, error } = await client.from('courses')
    .select('id,title,summary,price_paise,tax_basis_points,free_enrolment,description,category,level,duration_minutes,prerequisites,outcomes,thumbnail_url,instructor,certificate_lessons,certificate_quiz,certificate_attendance')
    .eq('id', course).eq('status', 'published').maybeSingle()
  if (error) throw new Error('Course could not load')
  if (!record) notFound()

  const [{ data: { user } }, outline] = await Promise.all([
    client.auth.getUser(), client.rpc('public_course_outline', { course }),
  ])
  let enrolment, lessons, progress, quizAvailable, loadError, profile, existingOrder, expired
  if (user) {
    const [access, identity] = await Promise.all([
      client.rpc('has_course_access', { course }),
      client.from('profiles').select('role,deactivated_at').eq('id', user.id).maybeSingle(),
    ])
    enrolment = access.data
    loadError = access.error || identity.error
    profile = identity.data
    if (!enrolment && profile?.role === 'learner') {
      const { data } = await client.from('course_enrolments').select('expires_at').eq('learner_id', user.id).eq('course_id', course)
        .is('revoked_at', null).maybeSingle()
      expired = data?.expires_at && Date.parse(data.expires_at) <= Date.now()
    }
    if (!enrolment && profile?.role === 'learner' && record.price_paise) {
      const result = await client.from('course_orders').select('id,status').eq('learner_id', user.id).eq('course_id', course)
        .in('status', ['pending', 'paid', 'approved']).maybeSingle()
      existingOrder = result.data
      loadError ||= result.error
    }
  }
  if (enrolment) {
    const [learning, activity, quiz] = await Promise.all([
      client.from('lessons').select('id,title,module_title,position,session_starts_at').eq('course_id', course).eq('published', true)
        .order('position').order('id'),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course).eq('learner_id', user.id)
        .order('viewed_at', { ascending: false }).order('lesson_id'),
      client.rpc('can_take_quiz', { course }),
    ])
    lessons = learning.data
    progress = activity.data
    quizAvailable = quiz.data
    loadError = learning.error || activity.error
  }
  const recent = progress?.find(entry => lessons?.some(lesson => lesson.id === entry.lesson_id))
  const completionTimes = new Map(progress?.map(entry => [entry.lesson_id, entry.completed_at]))
  const completed = new Set(lessons?.filter(lesson => {
    const completedAt = completionTimes.get(lesson.id)
    return completedAt && (!lesson.session_starts_at || Date.parse(completedAt) >= Date.parse(lesson.session_starts_at))
  }).map(lesson => lesson.id))
  const { order, certificate } = await searchParams
  const tax = Math.round((record.price_paise ?? 0) * (record.tax_basis_points ?? 0) / 10000)
  const total = (record.price_paise ?? 0) + tax
  return <main id="main" className="shell">
    <p><Link href="/">Course catalogue</Link></p>
    <h1>{record.title}</h1>
    {record.thumbnail_url && <img className="course-thumbnail" src={record.thumbnail_url} width="480" height="270"
      referrerPolicy="no-referrer" loading="lazy" alt="" />}
    {record.summary && <p className="course-copy">{record.summary}</p>}
    <ul className="course-facts">
      {record.category && <li>{record.category}</li>}
      {record.level && <li className="course-level">{record.level}</li>}
      {record.duration_minutes && <li>{record.duration_minutes} minutes</li>}
      {record.instructor && <li>Instructor {record.instructor}</li>}
    </ul>
    {record.description && <p className="course-copy">{record.description}</p>}
    {record.prerequisites && <section><h2>Prerequisites</h2><p className="course-copy">{record.prerequisites}</p></section>}
    {record.outcomes && <section><h2>Learning outcomes</h2><p className="course-copy">{record.outcomes}</p></section>}
    {!enrolment && record.price_paise && <p>Course price {formatInr(record.price_paise)}
      {tax > 0 && <> · Tax {formatInr(tax)} · <strong>Total {formatInr(total)}</strong></>}
    </p>}
    {!enrolment && outline.data?.length > 0 && <section className="panel editor-panel">
      <h2>Course outline</h2>
      <ol>{outline.data.map((lesson, index) => <li key={index}>
        {lesson.module_title && <span className="hint">{lesson.module_title} · </span>}{lesson.title}
      </li>)}</ol>
    </section>}
    {quizAvailable && <p><Link href={`/courses/${course}/quiz`}>Course assessment</Link></p>}
    {loadError ? <p className="notice">Your course access could not be checked. Please try again.</p>
      : !user ? <p className="notice"><Link href="/account">Sign in</Link> to open your lessons.</p>
      : profile?.deactivated_at ? <p className="notice">Contact Worxana to restore access to your account.</p>
      : profile?.role !== 'learner' && !enrolment ? <p><Link href={`/dashboard/courses/${course}`}>Manage this course</Link></p>
      : !enrolment ? <div className="notice">
        {order === 'unavailable' && <p role="status">This order could not be opened. Contact your training coordinator if you need help.</p>}
        {expired ? <p>Your course access has expired. Contact Worxana to renew it.</p>
          : existingOrder?.status === 'approved' ? <p>Your payment is on record. Contact Worxana to restore course access.</p>
          : existingOrder ? <p><Link href={`/dashboard/orders/${existingOrder.id}`}>View your existing order</Link></p>
          : record.price_paise ? <form action={startOrder.bind(null, course)}>
          <button className="button">Start order · {formatInr(total)}</button>
        </form> : record.free_enrolment ? <form action={joinCourse.bind(null, course)}>
          <button className="button">Enrol for free</button>
        </form> : <p>Contact your Worxana training coordinator to get enrolled.</p>}
      </div>
      : lessons.length === 0 ? <p className="notice">Lessons will appear here when Worxana publishes them.</p>
      : <section aria-labelledby="lesson-list">
        <h2 id="lesson-list">Lessons</h2>
        <p>{lessons.filter(lesson => completed.has(lesson.id)).length} of {lessons.length} completed</p>
        {recent && <Link className="button button-link" href={`/courses/${course}/lessons/${recent.lesson_id}`}>Resume learning</Link>}
        <ul>{lessons.map(lesson => <li key={lesson.id}>
          {lesson.module_title && <p className="hint">{lesson.module_title}</p>}
          <h3>{lesson.title}</h3>
          {completed.has(lesson.id) && <p className="hint">Completed</p>}
          <form action={openLesson.bind(null, course, lesson.id, false)} className="lesson-action">
            <button type="submit" className="button">Open lesson</button>
          </form>
        </li>)}</ul>
      </section>}
    {enrolment && <section className="panel editor-panel">
      <h2>Completion certificate</h2>
      {record.certificate_lessons > 0 && <p>Complete at least {record.certificate_lessons}% of the published lessons.</p>}
      {record.certificate_quiz === 'required' && <p>Pass the course assessment.</p>}
      {record.certificate_quiz === 'if_configured' && <p>Pass the course assessment if this course has published one.</p>}
      {record.certificate_attendance > 0 && <p>Attend at least {record.certificate_attendance}% of the published Meet sessions.</p>}
      {certificate === 'ineligible' && <p className="notice" role="status">The certificate is unavailable until the requirements are met.</p>}
      <form action={claimCertificate.bind(null, course)}><button className="button">Claim certificate</button></form>
    </section>}
  </main>
}
