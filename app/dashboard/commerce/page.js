import { DateField } from '../../date-field'
import Link from 'next/link'
import { isRecordId, requireSuperAdmin } from '../../../lib/course-access'
import { dateTimeInIndia, indiaLocalInput } from '../../../lib/dates'
import { formatInr } from '../../../lib/money'
import { pageNumber } from '../../../lib/paging'
import { Paging } from '../paging'
import { saveCoupon, savePaymentWindow } from './actions'

const messages = {
  saved: 'Changes saved.',
  invalid: 'Check the dates, limits, prices and reason.',
  duplicate: 'This coupon code is already in use.',
  learner: 'No active learner matched that email address.',
  'coupon-error': 'The coupon could not be saved. Check that the limits cover orders already using the code.',
  error: 'The payment window could not be saved.',
}

function CouponForm({ coupon, courses, lessons, email }) {
  return <form action={saveCoupon.bind(null, coupon?.id ?? null)}>
    <label>Code<input name="code" required minLength={3} maxLength={32} defaultValue={coupon?.code} /></label>
    <div className="workspace-columns">
      <label>Discount type<select name="kind" defaultValue={coupon?.discount_kind ?? 'percent'}>
        <option value="percent">Percentage off</option><option value="fixed">Fixed amount in INR</option>
      </select></label>
      <label>Discount value<input name="value" type="number" min="0.01" max={1000000} step="0.01" required
        defaultValue={coupon ? coupon.discount_value / 100 : undefined} /></label>
    </div>
    <label>Applies to<select name="scope" defaultValue={coupon?.scope ?? 'all'}>
      <option value="all">All purchases</option><option value="courses">Selected courses</option><option value="lessons">Selected special lessons</option>
    </select></label>
    <details open={coupon?.scope && coupon.scope !== 'all'}>
      <summary>Select eligible courses or special lessons</summary>
      <label>Courses<select name="courses" multiple size={4} defaultValue={coupon?.course_ids ?? []}>
        {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
      </select></label>
      <label>Special lessons<select name="lessons" multiple size={4} defaultValue={coupon?.lesson_ids ?? []}>
        {lessons.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.courses?.title} · {lesson.title}</option>)}
      </select></label>
    </details>
    <div className="workspace-columns">
      <DateField label="Valid from (IST)" name="from" type="datetime-local" required defaultValue={indiaLocalInput(coupon?.valid_from ?? new Date())} />
      <DateField label="Valid until (IST)" name="until" type="datetime-local" required defaultValue={indiaLocalInput(coupon?.valid_to)} />
      <label>Total uses<input name="total" type="number" min={1} max={100000} required defaultValue={coupon?.total_limit ?? 1} /></label>
      <label>Uses per learner<input name="perLearner" type="number" min={1} max={100000} required defaultValue={coupon?.learner_limit ?? 1} /></label>
    </div>
    <label>Restrict to this learner’s email (optional)<input name="email" type="email" maxLength={254} defaultValue={email ?? ''} /></label>
    <label className="inline-check"><input type="checkbox" name="enabled" defaultChecked={coupon?.enabled ?? true} /> Allow learners to use this coupon</label>
    <label>Reason<textarea name="reason" rows={2} maxLength={500} required /></label>
    <button className="button">{coupon ? 'Save coupon' : 'Create coupon'}</button>
  </form>
}

export default async function CommercePage({ searchParams }) {
  const { client } = await requireSuperAdmin()
  const query = await searchParams
  const page = pageNumber(query.page)
  const offset = (page - 1) * 25
  const learner = isRecordId(query.learner) ? query.learner : null
  const [settings, coupons, courses, lessons] = await Promise.all([
    client.from('checkout_settings').select('payment_window_hours').single(),
    client.from('checkout_coupons').select('*').order('code').range(offset, offset + 25),
    client.from('courses').select('id,title').order('title'),
    client.from('lessons').select('id,title,courses(title)').eq('is_special', true).order('title'),
  ])
  const items = coupons.data?.slice(0, 25) ?? []
  const ids = [...new Set([learner, ...items.map(coupon => coupon.learner_id)].filter(Boolean))]
  const people = ids.length ? await client.rpc('staff_people', { ids }) : { data: [] }
  const emails = new Map(people.data?.map(person => [person.id, person.email]))
  const options = { courses: courses.data ?? [], lessons: lessons.data ?? [] }
  const message = typeof query.status === 'string' && Object.hasOwn(messages, query.status) ? messages[query.status] : null
  return <main id="main" className="shell workspace-page">
    <p className="crumbs"><Link href="/dashboard">Back to dashboard</Link></p>
    <h1>Coupons and payment window</h1>
    {message && <p className="notice" role="status">{message}</p>}
    <div className="editor-grid">
      <section className="panel editor-panel"><h2>Payment window</h2>
        {settings.error ? <p className="notice">The payment window could not be loaded.</p> : <form action={savePaymentWindow}>
          <label>Hours to pay<input name="hours" type="number" min={1} max={720} required defaultValue={settings.data.payment_window_hours} /></label>
          <p className="hint">This applies when an order opens or a learner reopens an expired window.</p>
          <label>Reason<textarea name="reason" rows={2} maxLength={500} required /></label>
          <button className="button">Save payment window</button>
        </form>}
      </section>
      <section className="panel editor-panel" id="create-coupon"><h2>{learner ? 'Create reward coupon' : 'Create coupon'}</h2>
        {learner && !emails.has(learner) ? <p className="notice">The learner record could not be loaded.</p> :
          (courses.error || lessons.error) ? <p className="notice">The eligible products could not be loaded.</p> :
          <CouponForm {...options} email={emails.get(learner)} />}
      </section>
    </div>
    <section className="panel editor-panel"><h2>Existing coupons</h2>
      {coupons.error ? <p className="notice">Coupons could not be loaded.</p> : items.length ? items.map(coupon =>
        <details key={coupon.id}>
          <summary><strong>{coupon.code}</strong> · {coupon.discount_kind === 'fixed' ? formatInr(coupon.discount_value) : `${coupon.discount_value / 100}%`} off · {coupon.enabled ? 'Enabled' : 'Disabled'}</summary>
          <p className="hint">Valid until {dateTimeInIndia(coupon.valid_to)} IST</p>
          {courses.error || lessons.error || (coupon.learner_id && !emails.has(coupon.learner_id)) ?
            <p className="notice">The coupon choices could not be loaded.</p> :
            <CouponForm {...options} coupon={coupon} email={emails.get(coupon.learner_id)} />}
        </details>) : <p>No coupons yet.</p>}
      <Paging path="/dashboard/commerce" filters={{}} page={page} hasMore={(coupons.data?.length ?? 0) > 25} />
    </section>
  </main>
}
