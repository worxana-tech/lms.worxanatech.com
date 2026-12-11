import { LessonSubmit } from '../../navigation-feedback'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { accountPath } from '../../../lib/account-navigation'
import { nextCourseLesson } from '../../../lib/next-lesson'
import { joinCourse, openLesson } from './actions'
import { startLessonOrder, startOrder } from '../../dashboard/orders/actions'
import { checkoutTax, coursePrice, formatInr } from '../../../lib/money'
import { claimCertificate } from './quiz/actions'
import { dateTimeInIndia } from '../../../lib/dates'
import { checkoutMessages } from '../../../lib/checkout-messages'
import { PurchaseAccess } from '../../purchase-access'
import { courseLength } from '../../course-length'

function CheckoutForm({ action, label }) {
  return <form action={action} className="checkout-form">
    <label>Coupon code (optional)<input name="coupon" autoComplete="off" maxLength={32} /></label>
    <button className="button">{label}</button>
  </form>
}

export default async function CoursePage({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const client = await sessionClient()
  if (!client) notFound()

  const { data: record, error } = await client.from('courses')
    .select('id,title,summary,price_paise,returning_price_kind,returning_price_value,tax_basis_points,default_access_days,free_enrolment,description,category,level,duration_minutes,prerequisites,outcomes,thumbnail_url,instructor,certificate_lessons,certificate_quiz,certificate_attendance')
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
        .maybeSingle()
      expired = data?.expires_at && Date.parse(data.expires_at) <= Date.now()
    }
    if (!enrolment && profile?.role === 'learner' && record.price_paise) {
      const result = await client.from('course_orders').select('id,status').eq('learner_id', user.id).eq('course_id', course)
        .is('lesson_id', null).in('status', expired ? ['pending', 'paid'] : ['pending', 'paid', 'approved'])
        .order('placed_at', { ascending: false }).order('id').limit(1)
      existingOrder = result.data?.[0]
      loadError ||= result.error
    }
  }
  if (enrolment) {
    const [learning, activity, quiz] = await Promise.all([
      client.rpc('learner_lesson_outline', { course }),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course).eq('learner_id', user.id)
        .order('viewed_at', { ascending: false }).order('lesson_id'),
      client.rpc('can_take_quiz', { course }),
    ])
    lessons = learning.data
    progress = activity.data
    quizAvailable = quiz.data
    loadError = learning.error || activity.error
  }
  const completionTimes = new Map(progress?.map(entry => [entry.lesson_id, entry.completed_at]))
  const completed = new Set(lessons?.filter(lesson => {
    const completedAt = completionTimes.get(lesson.id)
    return completedAt && (!lesson.session_starts_at || Date.parse(completedAt) >= Date.parse(lesson.session_starts_at))
  }).map(lesson => lesson.id))
  const { order, certificate } = await searchParams
  const orderNotice = typeof order === 'string' && Object.hasOwn(checkoutMessages, order) ? checkoutMessages[order] : ''
  const price = coursePrice(record, expired)
  const taxRate = record.tax_basis_points ?? 0
  const tax = checkoutTax(price ?? 0, taxRate)
  const total = (price ?? 0) + tax
  const regularLessons = lessons?.filter(lesson => !lesson.is_special) ?? []
  const next = nextCourseLesson(regularLessons, progress ?? [])
  return <main id="main" className="shell course-page">
    <p className="crumbs"><Link href={enrolment ? "/dashboard" : "/catalogue"}>{enrolment ? "My learning" : "Course catalogue"}</Link></p>
    <section className="panel course-hero" aria-labelledby="course-title">
      <div>
        <h1 id="course-title">{record.title}</h1>
        {record.summary && <p className="course-copy">{record.summary}</p>}
        <ul className="course-facts">
          {record.category && <li>{record.category}</li>}
          {record.level && <li className="course-level">{record.level}</li>}
          {record.duration_minutes && <li>{courseLength(record.duration_minutes)}</li>}
          {record.instructor && <li>Instructor {record.instructor}</li>}
        </ul>
      </div>
      {record.thumbnail_url && <img className="course-thumbnail" src={record.thumbnail_url} width="480" height="270"
        referrerPolicy="no-referrer" loading="lazy" alt="" />}
    </section>
    {enrolment && next && <section className="panel dashboard-card next-learning centre-course-next">
      <p className="dashboard-kicker">Up next</p>
      <h2>{next.title}</h2>
      <p>{regularLessons.filter(lesson => completed.has(lesson.id)).length} of {regularLessons.length} lessons complete</p>
      <form action={openLesson.bind(null, course, next.id, false)}>
        <LessonSubmit>{progress?.length ? 'Continue lesson' : 'Start first lesson'}</LessonSubmit>
      </form>
    </section>}
    <div className="course-body">
    {(record.description || record.prerequisites || record.outcomes) && <section className="panel course-about" aria-label="About this course">
      {record.description && <p className="course-copy">{record.description}</p>}
      {(record.prerequisites || record.outcomes) && <div className="course-about-grid">
        {record.prerequisites && <div><h2>Prerequisites</h2><p className="course-copy">{record.prerequisites}</p></div>}
        {record.outcomes && <div><h2>Learning outcomes</h2><p className="course-copy">{record.outcomes}</p></div>}
      </div>}
    </section>}
    {!enrolment && record.price_paise > 0 && <>
      <p className="course-price">{expired && record.returning_price_kind ? 'Returning-learner price' : 'Course price'} {formatInr(price)}
        {tax > 0 && <> · Tax {formatInr(tax)} · <strong>Total {formatInr(total)}</strong></>}
      </p>
      <PurchaseAccess days={record.default_access_days} />
    </>}
    {!enrolment && outline.data?.length > 0 && <section className="panel editor-panel">
      <h2>Course outline</h2>
      <ol>{outline.data.map((lesson, index) => <li key={index}>
        {lesson.module_title && <span className="hint">{lesson.module_title} · </span>}{lesson.title}
      </li>)}</ol>
    </section>}
    {orderNotice && <p className="notice" role="status">{orderNotice}</p>}
    {quizAvailable && <p><Link href={`/courses/${course}/quiz`}>Course assessment</Link></p>}
    {loadError ? <p className="notice">Your course access could not be checked. Please try again.</p>
      : !user ? <p className="notice"><Link href={accountPath({ next: "/courses/" + course })}>Sign in</Link> to open your lessons.</p>
      : profile?.deactivated_at ? <p className="notice">Contact Worxana to restore access to your account.</p>
      : profile?.role !== 'learner' && !enrolment ? <p><Link href={`/dashboard/courses/${course}`}>Manage this course</Link></p>
      : !enrolment ? <div className="notice">
        {expired && <p>Your previous access has ended.</p>}
        {existingOrder?.status === 'approved' ? <p>Your payment is on record. Contact Worxana to restore course access.</p>
          : existingOrder ? <p><Link href={`/dashboard/orders/${existingOrder.id}`}>View your existing order</Link></p>
          : record.price_paise ? <CheckoutForm action={startOrder.bind(null, course)}
            label={`${expired ? 'Buy this course again' : 'Start order'} · ${formatInr(total)}`} />
          : record.free_enrolment && !expired ? <form action={joinCourse.bind(null, course)}>
          <button className="button">Enrol for free</button>
        </form> : <p>Contact your Worxana training coordinator to get enrolled.</p>}
      </div>
      : lessons.length === 0 ? <p className="notice">Lessons will appear here when Worxana publishes them.</p>
      : <section aria-labelledby="lesson-list">
        <h2 id="lesson-list">Lessons</h2>
        <div className="lesson-summary">
          <label>{regularLessons.filter(lesson => completed.has(lesson.id)).length} of {regularLessons.length} required lessons completed
            <progress value={regularLessons.filter(lesson => completed.has(lesson.id)).length} max={regularLessons.length || 1} /></label>
        </div>
        <ul className="lesson-grid">{lessons.map(lesson => <li key={lesson.id} data-special={lesson.is_special || undefined}
          data-state={lesson.locked ? 'locked' : completed.has(lesson.id) ? 'done' : undefined}>
          {lesson.module_title && <p className="lesson-module">{lesson.module_title}</p>}
          <h3>{lesson.title}</h3>
          {lesson.is_special && <p className="lesson-badge">{lesson.locked ? 'Locked special lesson' :
            `Special lesson · Access ends ${dateTimeInIndia(lesson.expires_at)} IST`}</p>}
          {!lesson.locked && completed.has(lesson.id) && <p className="lesson-badge">Completed</p>}
          {lesson.locked ? lesson.special_price_paise ? <>
            <PurchaseAccess days={lesson.special_access_days} special courseExpiry={lesson.course_expires_at} />
            <CheckoutForm action={startLessonOrder.bind(null, course, lesson.id)}
              label={`Unlock lesson · ${formatInr(lesson.special_price_paise + checkoutTax(lesson.special_price_paise, taxRate))}`} />
            </>
            : <p>Worxana has not opened this lesson for purchase yet.</p>
            : <form action={openLesson.bind(null, course, lesson.id, false)} className="lesson-action">
            <LessonSubmit>Open lesson</LessonSubmit>
          </form>}
        </li>)}</ul>
      </section>}
    {enrolment && <section className="panel editor-panel">
      <h2>Completion certificate</h2>
      {record.certificate_lessons > 0 && <p>Complete at least {record.certificate_lessons}% of the required lessons.</p>}
      {record.certificate_quiz === 'required' && <p>Pass the course assessment.</p>}
      {record.certificate_quiz === 'if_configured' && <p>Pass the course assessment if this course has published one.</p>}
      {record.certificate_attendance > 0 && <p>Attend at least {record.certificate_attendance}% of the required Meet sessions.</p>}
      {certificate === 'ineligible' && <p className="notice" role="status">The certificate is unavailable until the requirements are met.</p>}
      <form action={claimCertificate.bind(null, course)}><button className="button">Claim certificate</button></form>
    </section>}
    </div>
  </main>
}
