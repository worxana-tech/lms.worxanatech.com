import { Suspense, cache } from 'react'
import { PageLoading } from '../../page-loading'
import { shortDescription } from '../../../lib/page-text'
import { CoursePicture } from '../../course-picture'
import { platformSettings } from '../../../lib/platform-settings'
import { LessonSubmit } from '../../navigation-feedback'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAccountSession, isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'
import { accountPath } from '../../../lib/account-navigation'
import { nextCourseLesson } from '../../../lib/next-lesson'
import { joinCourse, joinWaitlist, leaveWaitlist, openLesson } from './actions'
import { startLessonOrder, startOrder } from '../../dashboard/orders/actions'
import { checkoutTax, coursePrice, formatInr } from '../../../lib/money'
import { stateLabel } from './quiz/quiz-labels'
import { CertificateCard } from './certificate-card'
import { dateInIndia, dateTimeInIndia } from '../../../lib/dates'
import { checkoutMessages } from '../../../lib/checkout-messages'
import { PurchaseAccess } from '../../purchase-access'
import { courseLength } from '../../course-length'
import { levelName } from '../../../lib/course-level'
import { accessEnded, accessSummary, batchDates, classDays, classTimes, dateOnly, weeklyEffort } from '../../course-schedule'
import { Icon } from '../../icons'
import { ProgressRing } from '../../dashboard/learner-widgets'

function CheckoutForm({ action, label, id }) {
  return <form action={action} className="checkout-form" id={id}>
    <label>Coupon code (optional)<input name="coupon" autoComplete="off" maxLength={32} /></label>
    <button className="button">{label}</button>
  </form>
}

function batchChip(row) {
  if (row.mine === 'offered') return [`Seat held for you until ${dateTimeInIndia(row.offer_expires_at)} IST`, 'good']
  if (row.mine === 'waitlisted') return [`You’re number ${row.my_position} on the waitlist`, 'accent']
  if (row.mine === 'ordered') return ['Your order', 'accent']
  if (row.mine === 'enrolled') return ['Your batch', 'good']
  if (row.state === 'full') return [row.waitlist ? 'Full · waitlist open' : 'Full', 'warn']
  if (row.state === 'upcoming') return ['Opens soon', 'muted']
  if (row.state === 'closed') return ['Enrolment closed', 'muted']
  return [row.seats_left === null ? 'Open' : `${row.seats_left} seat${row.seats_left === 1 ? '' : 's'} left`, 'good']
}

function BatchDetails({ row }) {
  return <div className="batch-option-text">
    <strong>{row.name}</strong>
    <span><Icon name="calendar" />{batchDates(row)}</span>
    <span><Icon name="clock" />{classDays(row.class_days)} · {classTimes(row.class_starts, row.class_ends)}</span>
    {row.state === 'upcoming' && <span className="hint">Enrolment opens {dateTimeInIndia(row.enrol_opens_at)} IST</span>}
    {['open', 'full'].includes(row.state) && !row.mine && <span className="hint">Enrol by {dateTimeInIndia(row.enrol_closes_at)} IST</span>}
  </div>
}

// One batch on the course page. Radios belong to the enrol form in the side panel (form="enrol-form").
function BatchOption({ row, course, pick, only }) {
  const selectable = row.state === 'open' || row.mine === 'offered'
  const [chip, tone] = batchChip(row)
  return <li className="batch-option" data-state={row.state} data-mine={row.mine ?? undefined}>
    {pick && selectable ? <label className="batch-pick">
      <input type="radio" name="batch" value={row.id} form="enrol-form" required defaultChecked={row.mine === 'offered' || only} />
      <BatchDetails row={row} />
    </label> : <div className="batch-pick"><BatchDetails row={row} /></div>}
    <div className="batch-option-side">
      <span className="quiz-chip" data-tone={tone}>{chip}</span>
      {pick && row.state === 'full' && row.waitlist && !row.mine && <form action={joinWaitlist.bind(null, course, row.id)}>
        <button className="button secondary">Join the waitlist</button></form>}
      {['waitlisted', 'offered'].includes(row.mine) && <form action={leaveWaitlist.bind(null, course, row.id)}>
        <button className="button secondary">{row.mine === 'offered' ? 'Give up this seat' : 'Leave the waitlist'}</button></form>}
    </div>
  </li>
}

// Published courses only, read once for the title and the page.
const publishedCourse = cache(async course => {
  const client = isRecordId(course) ? await sessionClient() : null
  if (!client) return { data: null }
  return client.from('courses')
    .select('id,title,summary,price_paise,returning_price_kind,returning_price_value,tax_basis_points,default_access_days,free_enrolment,description,category,level,duration_minutes,prerequisites,outcomes,thumbnail_url,instructor,certificate_enabled,language,weekly_effort_hours,access_mode,access_until,after_expiry,lesson_order,enrolment_kind,access_after_end_days')
    .eq('id', course).eq('status', 'published').maybeSingle()
})

export async function generateMetadata({ params }) {
  const { data } = await publishedCourse((await params).course)
  return data ? { title: data.title, description: shortDescription(data.summary) } : { title: 'Page not found' }
}

export default async function CoursePage({ params, searchParams }) {
  const [{ course }, client] = await Promise.all([params, sessionClient()])
  if (!isRecordId(course)) notFound()
  if (!client) notFound()

  const [{ data: record, error }, session, outline, { brand }] = await Promise.all([
    publishedCourse(course), getAccountSession(), client.rpc('public_course_outline', { course }), platformSettings(),
  ])
  if (error) throw new Error('Course could not load')
  if (!record) notFound()
  // The missing-page answer is settled above, so the loading shape cannot hide it.
  return <Suspense fallback={<PageLoading label="Loading course…" />}>
    <CourseDetails course={course} client={client} record={record} session={session} outline={outline} brand={brand} searchParams={searchParams} />
  </Suspense>
}

async function CourseDetails({ course, client, record, session, outline, brand, searchParams }) {
  const batchCourse = record.enrolment_kind === 'batches'
  const { user } = session
  const [batchResult, access] = await Promise.all([
    batchCourse ? client.rpc('course_batch_options', { course }) : { data: [] },
    user ? client.rpc('has_course_access', { course }) : null,
  ])
  const batchOptions = batchResult.data ?? []
  let enrolment, lessons, progress, quizzes = [], loadError, profile, existingOrder, expired, expiredAt, certificateStatus, readOnly
  if (user) {
    enrolment = access.data
    loadError = access.error
    profile = { role: session.role }
    if (!enrolment && profile?.role === 'learner') {
      const { data } = await client.from('course_enrolments').select('expires_at').eq('learner_id', user.id).eq('course_id', course)
        .maybeSingle()
      expired = data?.expires_at && Date.parse(data.expires_at) <= Date.now()
      expiredAt = expired ? data.expires_at : null
      readOnly = Boolean(expired && record.after_expiry === 'read')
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
    const [learning, activity, quiz, certificateCheck] = await Promise.all([
      client.rpc('learner_lesson_outline', { course }),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course).eq('learner_id', user.id)
        .order('viewed_at', { ascending: false }).order('lesson_id'),
      client.rpc('learner_course_quizzes', { course }),
      client.rpc('learner_certificate_status', { course }),
    ])
    certificateStatus = certificateCheck.data
    // Automatic certificates are normally issued the moment the last requirement is met. A result released later
    // (for example when a quiz closes) has no such moment, so the course page issues it on the next visit.
    if (certificateStatus?.issue === 'auto' && certificateStatus.eligible && !certificateStatus.certificate) {
      const issued = await client.rpc('issue_course_certificate', { course })
      if (!issued.error) certificateStatus = (await client.rpc('learner_certificate_status', { course })).data
    }
    lessons = learning.data
    progress = activity.data
    quizzes = Array.isArray(quiz.data) ? quiz.data.filter(item => item.state !== 'unavailable') : []
    loadError = learning.error || activity.error
  } else if (readOnly) {
    // Read-only lessons after access ends: the list stays, nothing else does.
    const [learning, activity] = await Promise.all([
      client.rpc('learner_lesson_outline', { course }),
      client.from('lesson_progress').select('lesson_id,completed_at,viewed_at').eq('course_id', course).eq('learner_id', user.id),
    ])
    lessons = learning.data
    progress = activity.data
    loadError ||= learning.error || activity.error
  }
  const completionTimes = new Map(progress?.map(entry => [entry.lesson_id, entry.completed_at]))
  const completed = new Set(lessons?.filter(lesson => {
    const completedAt = completionTimes.get(lesson.id)
    return completedAt && (!lesson.session_starts_at || Date.parse(completedAt) >= Date.parse(lesson.session_starts_at))
  }).map(lesson => lesson.id))
  const { order, certificate } = await searchParams
  const messages = checkoutMessages(brand.short)
  const orderNotice = typeof order === 'string' && Object.hasOwn(messages, order) ? messages[order] : ''
  // Batch and waitlist messages show inside the batch section, where the page scrolls to.
  const batchNotice = batchCourse && /^(batch|waitlist)-/.test(order ?? '') ? orderNotice : ''
  const price = coursePrice(record, expired)
  const taxRate = record.tax_basis_points ?? 0
  const tax = checkoutTax(price ?? 0, taxRate)
  const total = (price ?? 0) + tax
  const regularLessons = lessons?.filter(lesson => !lesson.is_special) ?? []
  // "Continue" never points at a lesson that is not open yet.
  const next = readOnly ? null : nextCourseLesson(regularLessons.filter(lesson => !lesson.held), progress ?? [])
  const closed = accessEnded(record)
  const doneCount = regularLessons.filter(lesson => completed.has(lesson.id)).length
  const myBatch = batchOptions.find(row => row.mine === 'enrolled')
  const selectable = batchOptions.filter(row => row.state === 'open' || row.mine === 'offered')
  const canPick = batchCourse && Boolean(user) && profile?.role === 'learner' && !profile?.deactivated_at && !enrolment
    && !existingOrder && !loadError && !closed && Boolean(record.price_paise || (record.free_enrolment && !expired))
  const noBatch = batchCourse && !selectable.length
  const nextBatch = batchOptions.find(row => ['open', 'upcoming', 'full'].includes(row.state))
  const enrolCta = loadError ? <p className="notice">Your course access could not be checked. Please try again.</p>
    : !user ? <div className="buy-action">
      <Link className="button buy-cta" href={accountPath({ next: '/courses/' + course })}>Sign in to enrol</Link>
      <p className="buy-note">Already enrolled? Sign in to open your lessons.</p>
    </div>
    : profile?.deactivated_at ? <p className="notice">Contact {brand.short} to restore access to your account.</p>
    : profile?.role !== 'learner' && !enrolment ? <Link className="button buy-cta" href={`/dashboard/courses/${course}`}>Manage this course</Link>
    : !enrolment ? <div className="buy-action">
      {expired && <p className="hint">Your previous access has ended.</p>}
      {existingOrder?.status === 'approved' ? <p className="hint">Your payment is on record. Contact {brand.short} to restore course access.</p>
        : existingOrder ? <Link className="button buy-cta" href={`/dashboard/orders/${existingOrder.id}`}>View your order</Link>
        : closed ? <p className="hint">Enrolment has closed: this course’s access period has ended.</p>
        : noBatch && (record.price_paise || record.free_enrolment) ? <p className="hint">No batch is taking enrolments right now. See the batches on this page.</p>
        : record.price_paise ? <>
          {batchCourse && <p className="hint">Choose your batch on this page, then start your order.</p>}
          <CheckoutForm action={startOrder.bind(null, course)} id="enrol-form"
            label={`${expired ? 'Buy this course again' : 'Start order'} · ${formatInr(total)}`} />
        </>
        : record.free_enrolment && !expired ? <form action={joinCourse.bind(null, course)} id="enrol-form">
          {batchCourse && <p className="hint">Choose your batch on this page first.</p>}
          <button className="button buy-cta">Enrol for free</button>
        </form> : <p className="hint">Contact your {brand.short} training coordinator to get enrolled.</p>}
    </div> : null
  const showLessons = enrolment || readOnly
  const facts = <ul className="course-facts">
    {record.level && <li><Icon name="layers" />{levelName(record.level)}</li>}
    {record.duration_minutes && <li><Icon name="clock" />{courseLength(record.duration_minutes)}</li>}
    {record.weekly_effort_hours && <li><Icon name="calendar" />{weeklyEffort(record.weekly_effort_hours)}</li>}
    {record.language && <li><Icon name="globe" />{record.language}</li>}
    {record.instructor && <li><Icon name="user" />{record.instructor}</li>}
    {batchCourse && !enrolment && nextBatch && <li><Icon name="users" />Next batch starts {dateOnly(nextBatch.starts_on)}</li>}
  </ul>
  const hasFacts = record.level || record.duration_minutes || record.weekly_effort_hours || record.language || record.instructor
  const requirements = (record.prerequisites || record.outcomes) && <div className="course-about-grid">
    {record.prerequisites && <div><h2>Prerequisites</h2><p className="course-copy">{record.prerequisites}</p></div>}
    {record.outcomes && <div><h2>Learning outcomes</h2><p className="course-copy">{record.outcomes}</p></div>}
  </div>
  const quizList = <ul className="quiz-links">{quizzes.map(item => {
    const label = stateLabel(item)
    return <li key={item.id}><Link href={`/courses/${course}/quiz/${item.id}`}>
      <Icon name="clipboard" /><span>{item.title}</span>
      {label && <span className="quiz-chip" data-tone={label.tone}>{label.text}</span>}
    </Link></li>
  })}</ul>
  return <main id="main" className="shell course-page course-layout">
    <p className="crumbs"><Link href={enrolment ? '/dashboard/learning' : '/catalogue'}>
      {enrolment ? 'My courses' : 'Course catalogue'}</Link></p>
    <div className="course-top">
      {showLessons ? <header className="course-title-row">
        <div className="course-title-art">
          <CoursePicture title={record.title} category={record.category} src={record.thumbnail_url} loading="eager" />
        </div>
        <div>
          <h1 id="course-title">{record.title}</h1>
          {record.category && <p className="hint">{record.category}</p>}
        </div>
      </header> : <section className="course-hero-card" aria-labelledby="course-title">
        <div className="course-hero-art" data-has-image={record.thumbnail_url ? '' : undefined}>
          <CoursePicture title={record.title} category={record.category} src={record.thumbnail_url} loading="eager" />
        </div>
        <div className="course-hero-copy">
          {record.category && <p className="eyebrow">{record.category}</p>}
          <h1 id="course-title">{record.title}</h1>
          {record.summary && <p className="course-copy">{record.summary}</p>}
          {facts}
        </div>
      </section>}
      {orderNotice && !batchNotice && <p className="notice" role="status">{orderNotice}</p>}
      {batchCourse && !enrolment && (!readOnly || canPick) && <section className="panel course-batches" aria-labelledby="batch-title">
        <h2 id="batch-title">{canPick && selectable.length ? 'Choose a batch' : 'Batches'}</h2>
        {batchNotice && <p className="notice" role="status">{batchNotice}</p>}
        {batchOptions.length ? <ul className="batch-options">{batchOptions.map(row =>
          <BatchOption key={row.id} row={row} course={course} pick={canPick} only={selectable.length === 1} />)}</ul>
          : <p className="hint">No batch is taking enrolments right now. Check back soon.</p>}
      </section>}
    </div>
    <aside className="buy-panel" aria-label={enrolment ? 'Your progress' : 'Enrolment'}>
      <div className="buy-card">
        {enrolment ? <>
          <div className="buy-progress">
            <ProgressRing value={doneCount} max={regularLessons.length || 1} size={76} stroke={8}
              label={`${doneCount} of ${regularLessons.length} lessons complete`} />
            <div><p className="buy-label">Your progress</p><p className="buy-big">{doneCount}<small> / {regularLessons.length} lessons</small></p></div>
          </div>
          {next ? <form action={openLesson.bind(null, course, next.id, false)}>
            <p className="buy-next">Up next · <strong>{next.title}</strong></p>
            <LessonSubmit arrow>{progress?.length ? 'Continue lesson' : 'Start first lesson'}</LessonSubmit>
          </form> : regularLessons.length > 0 && <p className="hint">You’re up to date with this course.</p>}
          {quizzes.length > 0 && <a className="text-action" href="#course-quizzes-title">
            {quizzes.length === 1 ? '1 quiz' : `${quizzes.length} quizzes`}</a>}
        </> : <>
          <p className="buy-label">{record.price_paise > 0 ? (expired && record.returning_price_kind ? 'Returning-learner price' : 'Course price')
            : record.free_enrolment ? 'Enrolment' : 'Access'}</p>
          <p className="buy-big">{record.price_paise > 0 ? formatInr(price).replace(/\.00$/, '') : record.free_enrolment ? 'Free' : 'By invitation'}</p>
          {record.price_paise > 0 && tax > 0 && <p className="buy-tax">+ {formatInr(tax)} tax · <strong>Total {formatInr(total)}</strong></p>}
          {record.price_paise > 0 && (['date', 'batch_end'].includes(record.access_mode)
            ? !closed && <p className="hint">{accessSummary(record)}.</p>
            : <PurchaseAccess days={record.default_access_days} />)}
          {enrolCta}
          <ul className="buy-includes">
            <li><Icon name="video" />Live classes on Google Meet</li>
            <li><Icon name="layers" />Lessons and recordings</li>
            {record.certificate_enabled && <li><Icon name="award" />Verifiable certificate</li>}
          </ul>
        </>}
      </div>
    </aside>
    <div className="course-main">
      {enrolment && myBatch && <section className="panel course-batches your-batch" aria-labelledby="batch-title">
        <h2 id="batch-title">Your batch</h2>
        {batchNotice && <p className="notice" role="status">{batchNotice}</p>}
        <BatchDetails row={myBatch} />
      </section>}
      {!showLessons && (record.description || requirements) && <section className="panel course-about" aria-label="About this course">
        {record.description && <><h2>About this course</h2><p className="course-copy">{record.description}</p></>}
        {requirements}
      </section>}
      {!showLessons && outline.data?.length > 0 && <section className="panel course-outline" aria-labelledby="outline-title">
        <h2 id="outline-title">Course outline</h2>
        <ol className="outline-list">{outline.data.map((lesson, index) => <li key={index}>
          <span className="outline-index" aria-hidden="true">{index + 1}</span>
          <div>{lesson.module_title && <span className="hint">{lesson.module_title}</span>}<strong>{lesson.title}</strong></div>
        </li>)}</ol>
      </section>}
      {showLessons && !loadError && (lessons.length === 0 ? <p className="notice">Lessons will appear here when {brand.short} publishes them.</p>
        : <section aria-labelledby="lesson-list" className="course-lessons">
          {readOnly && <p className="notice read-only-notice"><Icon name="book" /><span>Your access ended on {dateInIndia(expiredAt)}.
            Lesson notes and handouts stay readable; live classes, recordings, quizzes and progress have ended.</span></p>}
          <div className="section-heading"><h2 id="lesson-list">Lessons</h2><span className="hint">{doneCount} of {regularLessons.length} required complete</span></div>
          {enrolment && record.lesson_order === 'sequential' && <p className="hint lesson-order-hint">Lessons open in order: mark each one complete to unlock the next.</p>}
          <ul className="lesson-grid">{lessons.map((lesson, index) => {
            const held = !lesson.locked && lesson.held
            return <li key={lesson.id} data-special={lesson.is_special || undefined}
              data-state={lesson.locked ? 'locked' : held ? 'held' : completed.has(lesson.id) ? 'done' : next?.id === lesson.id ? 'next' : undefined}
              style={{ '--i': Math.min(index, 10) }}>
              <span className="lesson-state" aria-hidden="true"><Icon name={lesson.locked || held ? 'lock' : completed.has(lesson.id) ? 'check' : lesson.session_starts_at ? 'video' : 'play'} /></span>
              <div className="lesson-text">
                {lesson.module_title && <p className="lesson-module">{lesson.module_title}</p>}
                <h3>{lesson.title}</h3>
                {lesson.is_special && <p className="lesson-badge">{lesson.locked ? 'Locked special lesson' :
                  `Special lesson · Access ends ${dateTimeInIndia(lesson.expires_at)} IST`}</p>}
                {held && <p className="lesson-badge lesson-held">{held === 'order' ? 'Finish the previous lesson first'
                  : lesson.available_at ? `Opens ${dateTimeInIndia(lesson.available_at)} IST` : 'Not open yet'}</p>}
                {!lesson.locked && completed.has(lesson.id) && <p className="lesson-badge">Completed</p>}
              </div>
              {lesson.locked ? readOnly ? <p className="hint">Not included after access ends.</p>
                : lesson.special_price_paise ? <div className="lesson-unlock">
                  <PurchaseAccess days={lesson.special_access_days} special courseExpiry={lesson.course_expires_at} />
                  <CheckoutForm action={startLessonOrder.bind(null, course, lesson.id)}
                    label={`Unlock lesson · ${formatInr(lesson.special_price_paise + checkoutTax(lesson.special_price_paise, taxRate))}`} />
                </div>
                : <p className="hint">{brand.short} has not opened this lesson for purchase yet.</p>
                : held ? null
                : <form action={openLesson.bind(null, course, lesson.id, false)} className="lesson-action">
                  <LessonSubmit>{readOnly ? 'Read' : 'Open'}</LessonSubmit>
                </form>}
            </li>
          })}</ul>
        </section>)}
      {enrolment && quizzes.length > 0 && <section className="panel course-quizzes" aria-labelledby="course-quizzes-title">
        <h2 id="course-quizzes-title">Quizzes</h2>
        {quizList}
      </section>}
      {enrolment && <CertificateCard course={course} status={certificateStatus} notice={certificate} />}
      {showLessons && (record.summary || hasFacts || record.description || requirements) && <details className="panel course-about">
        <summary>About this course</summary>
        {record.summary && <p className="course-copy">{record.summary}</p>}
        {hasFacts && facts}
        {record.description && <p className="course-copy">{record.description}</p>}
        {requirements}
      </details>}
    </div>
  </main>
}
