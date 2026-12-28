import { PageHeading, EmptyState } from '../heading'
import { DateField } from '../../date-field'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireSuperAdmin } from '../../../lib/course-access'
import { dateTimeInIndia, indiaLocalInput } from '../../../lib/dates'
import { formatInr } from '../../../lib/money'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'
import { FieldReason, StaffForm } from '../staff-form'
import { saveCoupon, savePaymentWindow } from './actions'
import { commerceUrl } from './links'

const messages = {
  saved: 'Changes saved.',
}

function CouponForm({ coupon, courses, lessons, email }) {
  return <StaffForm reasons action={saveCoupon.bind(null, coupon?.id ?? null)}>
    <label>Code<input name="code" required minLength={3} maxLength={32} defaultValue={coupon?.code} /><FieldReason name="code" /></label>
    <div className="workspace-columns">
      <label>Discount type<select name="kind" defaultValue={coupon?.discount_kind ?? 'percent'}>
        <option value="percent">Percentage off</option><option value="fixed">Fixed amount in INR</option>
      </select><FieldReason name="kind" /></label>
      <label>Discount value<input name="value" type="number" min="0.01" max={1000000} step="0.01" required
        defaultValue={coupon ? coupon.discount_value / 100 : undefined} /><FieldReason name="value" /></label>
    </div>
    <label>Applies to<select name="scope" defaultValue={coupon?.scope ?? 'all'}>
      <option value="all">All purchases</option><option value="courses">Selected courses</option><option value="lessons">Selected special lessons</option>
    </select><FieldReason name="scope" /></label>
    <details open={coupon?.scope && coupon.scope !== 'all'}>
      <summary>Select eligible courses or special lessons</summary>
      <label>Courses<select name="courses" multiple size={4} defaultValue={coupon?.course_ids ?? []}>
        {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
      </select><FieldReason name="courses" /></label>
      <label>Special lessons<select name="lessons" multiple size={4} defaultValue={coupon?.lesson_ids ?? []}>
        {lessons.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.courses?.title} · {lesson.title}</option>)}
      </select><FieldReason name="lessons" /></label>
    </details>
    <div className="workspace-columns">
      <div><DateField label="Valid from (IST)" name="from" type="datetime-local" required defaultValue={indiaLocalInput(coupon?.valid_from ?? new Date())} /><FieldReason name="from" /></div>
      <div><DateField label="Valid until (IST)" name="until" type="datetime-local" required defaultValue={indiaLocalInput(coupon?.valid_to)} /><FieldReason name="until" /></div>
      <label>Total uses<input name="total" type="number" min={1} max={100000} required defaultValue={coupon?.total_limit ?? 1} /><FieldReason name="total" /></label>
      <label>Uses per learner<input name="perLearner" type="number" min={1} max={100000} required defaultValue={coupon?.learner_limit ?? 1} /><FieldReason name="perLearner" /></label>
    </div>
    <label>Restrict to this learner’s email (optional)<input name="email" type="email" maxLength={254} defaultValue={email ?? ''} /><FieldReason name="email" /></label>
    <label className="inline-check"><input type="checkbox" name="enabled" defaultChecked={coupon?.enabled ?? true} /> Allow learners to use this coupon</label>
    <label>Reason<textarea name="reason" rows={2} maxLength={500} required /><FieldReason name="reason" /></label>
    <button className="button">{coupon ? 'Save coupon' : 'Create coupon'}</button>
  </StaffForm>
}

function CouponNotice({ status }) {
  if (typeof status !== 'string' || !Object.hasOwn(messages, status)) return null
  return <p className="notice" role="status">{messages[status]}</p>
}

export async function generateMetadata({ searchParams }) {
  const query = await searchParams
  return { title: query.view === 'settings' ? 'Payment window' : query.coupon ? 'Edit coupon' : query.view === 'create' || query.learner ? 'Create coupon' : 'Coupons' }
}

export default async function CommercePage({ searchParams }) {
  const { client } = await requireSuperAdmin()
  const query = await searchParams
  const coupon = isRecordId(query.coupon) ? query.coupon : null
  const learner = isRecordId(query.learner) ? query.learner : null

  if (query.view === 'settings') return <PaymentWindow client={client} status={query.status} />
  if (query.view === 'create' || coupon || learner) return <EditCoupon client={client} couponId={coupon} learner={coupon ? null : learner} status={query.status} />

  const page = pageNumber(query.page)
  const offset = (page - 1) * 25
  const { data, error } = await client.from('checkout_coupons')
    .select('id,code,discount_kind,discount_value,valid_from,valid_to,enabled').order('code').order('id').range(offset, offset + 25)
  const now = Date.now()
  return <main id="main" className="shell workspace-page">
    <PageHeading section="Payments" title="Coupons" description="Manage discounts and the time allowed for payment.">
      <div className="editor-related">
        <Link href={commerceUrl({ view: 'settings' })}>Payment window settings</Link>
        <Link className="button" href={commerceUrl({ view: 'create' })}>Create coupon</Link>
      </div>
    </PageHeading>
    <CouponNotice status={query.status} />
    <section className="panel editor-panel">
      <h2>Existing coupons</h2>
      {error ? <p className="notice">Coupons could not be loaded.</p> : data.length ? <ul className="dashboard-list editor-records">
        {data.slice(0, 25).map(coupon => {
          const state = !coupon.enabled ? 'Disabled' : Date.parse(coupon.valid_to) <= now ? 'Expired'
            : Date.parse(coupon.valid_from) > now ? 'Scheduled' : 'Active'
          const discount = coupon.discount_kind === 'fixed' ? formatInr(coupon.discount_value) : (coupon.discount_value / 100) + '%'
          return <li key={coupon.id}>
            <div><Link prefetch={false} href={commerceUrl({ coupon: coupon.id })}>{coupon.code}</Link>
              <p>{discount} off · {state === 'Scheduled' ? 'Starts ' + dateTimeInIndia(coupon.valid_from)
                : 'Valid until ' + dateTimeInIndia(coupon.valid_to)} IST</p></div>
            <span className="course-state" data-state={state === 'Active' ? 'published' : undefined}>{state}</span>
          </li>
        })}
      </ul> : <EmptyState icon="tag" href={commerceUrl({ view: 'create' })} action="Create a coupon">No coupons yet.</EmptyState>}
      <Paging path="/dashboard/commerce" page={page} hasMore={(data?.length ?? 0) > 25} />
    </section>
  </main>
}

async function EditCoupon({ client, couponId, learner, status }) {
  const [existing, courses, lessons] = await Promise.all([
    couponId && client.from('checkout_coupons').select('*').eq('id', couponId).maybeSingle(),
    client.from('courses').select('id,title').order('title'),
    client.from('lessons').select('id,title,courses(title)').eq('is_special', true).order('title'),
  ])
  if (existing?.error) throw new Error('The coupon could not be loaded')
  const coupon = existing?.data
  if (couponId && !coupon) notFound()
  const accountId = coupon?.learner_id || learner
  const person = accountId && await client.rpc('staff_people', { ids: [accountId] })
  const email = person?.data?.[0]?.email
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href={commerceUrl()}>All coupons</Link></p>
    <h1>{coupon ? 'Edit ' + coupon.code : learner ? 'Create reward coupon' : 'Create coupon'}</h1>
    <CouponNotice status={status} />
    <section className="panel editor-panel" id="create-coupon" aria-label="Coupon details">
      {accountId && !email ? <p className="notice">The learner record could not be loaded.</p>
        : courses.error || lessons.error ? <p className="notice">The eligible products could not be loaded.</p>
          : <CouponForm coupon={coupon} courses={courses.data} lessons={lessons.data} email={email} />}
    </section>
  </main>
}

async function PaymentWindow({ client, status }) {
  const { data, error } = await client.from('checkout_settings').select('payment_window_hours').single()
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href={commerceUrl()}>All coupons</Link></p>
    <h1>Payment window settings</h1>
    <CouponNotice status={status} />
    <section className="panel editor-panel" aria-label="Payment window">
      {error || !data ? <p className="notice">The payment window could not be loaded.</p> : <StaffForm reasons action={savePaymentWindow}>
        <label>Hours to pay<input name="hours" type="number" min={1} max={720} required defaultValue={data.payment_window_hours} /><FieldReason name="hours" /></label>
        <p className="hint">This applies when an order opens or a learner reopens an expired window.</p>
        <label>Reason<textarea name="reason" rows={2} maxLength={500} required /><FieldReason name="reason" /></label>
        <button className="button">Save payment window</button>
      </StaffForm>}
    </section>
  </main>
}
