import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { formatInr, orderDisplayStatus, orderStatus } from '../../../../lib/money'
import { changeOrder, changeSpecialAccess, closeOrder, reopenOrder } from '../actions'
import { dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'
import { OrderCouponForm } from './coupon-form'

export default async function OrderPage({ params, searchParams }) {
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client, user, role } = await requireLearnerSession()
  const entry = await client.from('course_orders')
    .select('id,learner_id,course_id,lesson_id,item_title,status,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,refunded_paise,placed_at,paid_at,approved_at,closed_at,close_reason,payment_due_at,cancellation_requested_at,cancellation_request_reason,courses(title)')
    .eq('id', order).maybeSingle()
  if (entry.error) throw new Error('Order could not load')
  if (!entry.data) notFound()
  const data = entry.data
  const finance = role === 'super_admin'
  const { status } = await searchParams
  const [ledger, people, history, specialAccess] = finance ? await Promise.all([
    client.from('bank_payment_events').select('id,kind,reference,amount_paise,recorded_at,reason,occurred_on').eq('order_id', order).order('occurred_on').order('recorded_at'),
    client.rpc('staff_people', { ids: [data.learner_id] }),
    client.from('staff_audit_log').select('id,recorded_at,changes').eq('resource', 'course_orders').eq('subject_id', order).order('recorded_at'),
    data.lesson_id ? client.from('special_lesson_access').select('expires_at,revoked_at').eq('order_id', order).maybeSingle() : null,
  ]) : []
  const person = people?.data?.[0]
  const courseAccess = data.learner_id === user.id && data.status === 'approved'
    ? (await (data.lesson_id ? client.rpc('has_lesson_access', { course: data.course_id, lesson: data.lesson_id })
      : client.rpc('has_course_access', { course: data.course_id }))).data : null
  const vpa = process.env.UPI_PAYEE_VPA
  const payee = process.env.UPI_PAYEE_NAME?.trim()
  const showVpa = vpa && /^[A-Za-z0-9._-]+@[A-Za-z0-9_-]+$/.test(vpa)
  const pending = data.status === 'pending'
  const paymentOpen = pending && !data.cancellation_requested_at && Date.parse(data.payment_due_at) > Date.now()
  const reopen = reopenOrder.bind(null, order, data.course_id, data.lesson_id)
  const accessLink = data.lesson_id ? `/courses/${data.course_id}/lessons/${data.lesson_id}` : `/courses/${data.course_id}`
  return <main id="main" className="shell">
    <p><Link href="/dashboard/orders">All orders</Link></p>
    <h1>{data.item_title || data.courses?.title || 'Course order'}</h1>
    {data.lesson_id && <p>Special lesson in {data.courses?.title}</p>}
    <section className="panel">
      <h2>{orderDisplayStatus(data)}</h2>
      {finance && <p>Learner <Link href={`/dashboard/learners/${data.learner_id}`}>{person?.full_name || person?.email || 'Open learner record'}</Link>
        {person?.full_name && <> · {person.email}</>}</p>}
      <p>Order reference <code>{order}</code></p>
      <p>Placed <time dateTime={data.placed_at}>{dateTimeInIndia(data.placed_at)} IST</time></p>
      {data.subtotal_paise != null && <>
        <p>Price before discount {formatInr(data.subtotal_paise)}</p>
        {data.coupon_code && <p>Coupon {data.coupon_code} · Discount {formatInr(data.discount_paise)}</p>}
        <p>Tax {formatInr(data.tax_paise)}</p>
      </>}
      <p>Total {formatInr(data.amount_paise)}</p>
      {data.subtotal_paise == null && data.tax_paise > 0 && <p>Price {formatInr(data.amount_paise - data.tax_paise)} · Tax {formatInr(data.tax_paise)}</p>}
      {data.amount_paise === 0 && <p>No payment required.</p>}
      {data.refunded_paise > 0 && <p>Refunded {formatInr(data.refunded_paise)}</p>}
      {data.paid_at && <p>Payment confirmed <time dateTime={data.paid_at}>{data.paid_at.slice(0, 10)}</time></p>}
      {data.paid_at && <p><Link href={`/dashboard/orders/${order}/receipt`}>View payment acknowledgement</Link></p>}
      {courseAccess && <Link href={accessLink}>{data.lesson_id ? 'Open lesson' : 'Open course'}</Link>}
      {!finance && data.status === 'approved' && !courseAccess && <p>Access has ended. <Link href={`/courses/${data.course_id}`}>Check your options on the course page</Link>.</p>}
      {data.closed_at && <p>Closed {dateTimeInIndia(data.closed_at)} IST · {data.close_reason}</p>}
      {status === 'saved' && <p className="notice" role="status">Order updated.</p>}
      {status === 'coupon-applied' && <p className="notice" role="status">Coupon applied.</p>}
      {status === 're-priced' && <p className="notice" role="status">Your previous payment window expired. Review the total on this new order before paying.</p>}
      {status === 'requested' && <p className="notice" role="status">Worxana will check for payment before closing this order.</p>}
      {status === 'bank-date' && <p className="notice" role="status">The bank date must be on or after the order date.</p>}
      {status === 'course-inactive' && <p className="notice" role="status">The learner needs active course access before the lesson can be unlocked.</p>}
      {status === 'special-access-error' && <p className="notice" role="status">The date must fit within the learner’s course access period.</p>}
      {(status === 'error' || status === 'invalid') && <p className="notice" role="status">The update could not be saved. Check the details and current order stage.</p>}
      {!finance && paymentOpen && <p>Payment window ends <time dateTime={data.payment_due_at}>{dateTimeInIndia(data.payment_due_at)} IST</time>.</p>}
      {role === 'learner' && data.learner_id === user.id && paymentOpen && <OrderCouponForm order={order} />}
      {!finance && paymentOpen && <p className="notice">{showVpa
        ? <>Pay exactly {formatInr(data.amount_paise)} to <strong>{vpa}</strong>{payee && <> ({payee})</>} using your UPI app. Share your order reference and bank transaction reference with Worxana for verification.</>
        : 'Contact your Worxana coordinator for payment instructions and share the order reference above.'}</p>}
      {!finance && pending && !paymentOpen && <p>If you already paid, share the bank reference with Worxana so they can verify your payment.</p>}
      {!finance && pending && !paymentOpen && !data.cancellation_requested_at && data.learner_id === user.id &&
        <form action={reopen}><button className="button">Reopen payment window</button></form>}
      {data.cancellation_requested_at && <p>Cancellation requested · {data.cancellation_request_reason}</p>}
      {pending && (finance || (data.learner_id === user.id && !data.cancellation_requested_at)) && <details>
        <summary>{finance ? 'Close unpaid order' : 'Request cancellation'}</summary>
        {finance ? <p>Check the bank statement before closing this order.</p>
          : <p>Worxana will check for payment before closing this order.</p>}
        <form action={closeOrder.bind(null, order, 'cancelled')}>
          <label>Cancellation reason<textarea name="reason" required maxLength={500} rows={2} /></label>
          <button className="button">{finance ? 'Confirm cancellation' : 'Request cancellation'}</button>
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
        <button className="button">{data.lesson_id ? 'Approve lesson access' : 'Approve course access'}</button>
      </form>}
      {data.amount_paise > data.refunded_paise && ['paid', 'approved'].includes(data.status) &&
        <BankForm order={order} kind="refund" amount={data.amount_paise - data.refunded_paise} placedAt={data.placed_at} />}
      {specialAccess?.data && !specialAccess.data.revoked_at && <details className="subsection"><summary>Manage special lesson access</summary>
        <form action={changeSpecialAccess.bind(null, order, false)}>
          <label>Last day of access (IST)<input type="date" name="expiry" required
            defaultValue={indiaLocalInput(specialAccess.data.expires_at).slice(0, 10)} /></label>
          <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">Save access expiry</button>
        </form>
        <form className="subsection" action={changeSpecialAccess.bind(null, order, true)}>
          <label>Reason for revoking<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">Revoke lesson access</button>
        </form>
      </details>}
      {ledger.error && <p className="notice">Ledger entries could not be loaded.</p>}
      {ledger.data?.length > 0 && <ul>{ledger.data.map(event =>
        <li key={event.id}><strong>{event.kind === 'payment' ? 'Payment' : 'Refund'}</strong><p>{formatInr(event.amount_paise)} · {event.reference} · Bank date {event.occurred_on}</p>
          <p className="hint">Recorded {dateTimeInIndia(event.recorded_at)} IST</p>
          {event.reason && <p>{event.reason}</p>}</li>)}</ul>}
      {history.data?.length > 0 && <details><summary>Order status history</summary><ol>{history.data.map(event =>
        <li key={event.id}>{dateTimeInIndia(event.recorded_at)} IST · {event.changes.state || orderStatus[event.changes.after] || 'Order updated'}</li>)}</ol></details>}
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
