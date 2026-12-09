import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { formatInr, orderStatus } from '../../../../lib/money'
import { changeOrder, closeOrder } from '../actions'
import { dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'

export default async function OrderPage({ params, searchParams }) {
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client, user, role } = await requireLearnerSession()
  const entry = await client.from('course_orders')
    .select('id,learner_id,course_id,status,amount_paise,tax_paise,refunded_paise,placed_at,paid_at,approved_at,closed_at,close_reason,courses(title)')
    .eq('id', order).maybeSingle()
  if (entry.error) throw new Error('Order could not load')
  if (!entry.data) notFound()
  const data = entry.data
  const finance = role === 'super_admin'
  const { status } = await searchParams
  const [ledger, people, history] = finance ? await Promise.all([
    client.from('bank_payment_events').select('id,kind,reference,amount_paise,recorded_at,reason,occurred_on').eq('order_id', order).order('occurred_on').order('recorded_at'),
    client.rpc('staff_people', { ids: [data.learner_id] }),
    client.from('staff_audit_log').select('id,recorded_at,changes').eq('resource', 'course_orders').eq('subject_id', order).order('recorded_at'),
  ]) : []
  const person = people?.data?.[0]
  const courseAccess = data.learner_id === user.id && data.status === 'approved'
    ? (await client.rpc('has_course_access', { course: data.course_id })).data : null
  const vpa = process.env.UPI_PAYEE_VPA
  const showVpa = vpa && /^[A-Za-z0-9._-]+@[A-Za-z0-9_-]+$/.test(vpa)
  return <main id="main" className="shell">
    <p><Link href="/dashboard/orders">All orders</Link></p>
    <h1>{data.courses?.title || 'Course order'}</h1>
    <section className="panel">
      <h2>{orderStatus[data.status]}</h2>
      {finance && <p>Learner <Link href={`/dashboard/learners/${data.learner_id}`}>{person?.full_name || person?.email || 'Open learner record'}</Link>
        {person?.full_name && <> · {person.email}</>}</p>}
      <p>Order reference <code>{order}</code></p>
      <p>Placed <time dateTime={data.placed_at}>{dateTimeInIndia(data.placed_at)} IST</time></p>
      <p>Total {formatInr(data.amount_paise)}</p>
      {data.tax_paise > 0 && <p>Course price {formatInr(data.amount_paise - data.tax_paise)} · Tax {formatInr(data.tax_paise)}</p>}
      {data.refunded_paise > 0 && <p>Refunded {formatInr(data.refunded_paise)}</p>}
      {data.paid_at && <p>Payment confirmed <time dateTime={data.paid_at}>{data.paid_at.slice(0, 10)}</time></p>}
      {data.paid_at && <p><Link href={`/dashboard/orders/${order}/receipt`}>View payment acknowledgement</Link></p>}
      {courseAccess && <Link href={`/courses/${data.course_id}`}>Open course</Link>}
      {!finance && data.status === 'approved' && !courseAccess && <p>Course access is paused. Contact Worxana to restore it.</p>}
      {data.closed_at && <p>Closed {dateTimeInIndia(data.closed_at)} IST · {data.close_reason}</p>}
      {status === 'saved' && <p className="notice" role="status">Order updated.</p>}
      {status === 'bank-date' && <p className="notice" role="status">The bank date must be on or after the order date.</p>}
      {(status === 'error' || status === 'invalid') && <p className="notice" role="status">The update could not be saved. Check the details and current order stage.</p>}
      {!finance && data.status === 'pending' && <p className="notice">{showVpa
        ? <>Pay exactly {formatInr(data.amount_paise)} to <strong>{vpa}</strong> using your UPI app. Share your order reference and bank transaction reference with Worxana for verification.</>
        : 'Contact your Worxana coordinator for payment instructions and share the order reference above.'}</p>}
      {data.status === 'pending' && (finance || data.learner_id === user.id) && <details>
        <summary>Close unpaid order</summary>
        {!finance && <p>If you already sent payment, contact Worxana with the bank reference before cancelling.</p>}
        <form action={closeOrder.bind(null, order, 'cancelled')}>
          <label>Cancellation reason<textarea name="reason" required maxLength={500} rows={2} /></label>
          <button className="button">Cancel order</button>
        </form>
        {finance && <form className="subsection" action={closeOrder.bind(null, order, 'failed')}>
          <label>Payment failure reason<textarea name="reason" required maxLength={500} rows={2} /></label>
          <button className="button">Mark payment failed</button>
        </form>}
      </details>}
    </section>
    {finance && <section className="panel editor-panel">
      <h2>Bank reconciliation</h2>
      {data.status === 'pending' && <BankForm order={order} kind="payment" amount={data.amount_paise} placedAt={data.placed_at} />}
      {data.status === 'paid' && <form className="subsection" action={changeOrder.bind(null, order, 'approve')}>
        <button className="button">Approve course access</button>
      </form>}
      {['paid', 'approved'].includes(data.status) && <BankForm order={order} kind="refund" amount={data.amount_paise - data.refunded_paise} placedAt={data.placed_at} />}
      {ledger.error && <p className="notice">Ledger entries could not be loaded.</p>}
      {ledger.data?.length > 0 && <ul>{ledger.data.map(event =>
        <li key={event.id}><strong>{event.kind === 'payment' ? 'Payment' : 'Refund'}</strong><p>{formatInr(event.amount_paise)} · {event.reference} · Bank date {event.occurred_on}</p>
          <p className="hint">Recorded {dateTimeInIndia(event.recorded_at)} IST</p>
          {event.reason && <p>{event.reason}</p>}</li>)}</ul>}
      {history.data?.length > 0 && <details><summary>Order status history</summary><ol>{history.data.map(event =>
        <li key={event.id}>{dateTimeInIndia(event.recorded_at)} IST · {orderStatus[event.changes.after] ?? event.changes.after}</li>)}</ol></details>}
    </section>}
  </main>
}

function BankForm({ order, kind, amount, placedAt }) {
  return <form className="subsection" action={changeOrder.bind(null, order, kind)}>
    <label>{kind === 'payment' ? 'Verified amount received' : 'Amount already refunded'} in INR
      <input name="amount" type="number" min="0.01" step="0.01" max={amount / 100}
        defaultValue={kind === 'payment' ? amount / 100 : undefined} required />
    </label>
    <label>Bank transaction reference<input name="reference" required minLength={6} maxLength={80} /></label>
    <label>Transaction date on the bank statement<input name="bankDate" type="date" required min={indiaLocalInput(placedAt).slice(0, 10)}
      max={indiaLocalInput(new Date()).slice(0, 10)} /></label>
    <label>Verification or refund reason<textarea name="reason" rows={2} required maxLength={500} /></label>
    <button className="button">{kind === 'payment' ? 'Record verified payment' : 'Record refund'}</button>
  </form>
}
