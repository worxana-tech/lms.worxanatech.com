import { platformSettings } from '../../../../lib/platform-settings'
import { DateField } from '../../../date-field'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { formatInr, orderDisplayStatus, orderPayments, orderStatus, underpaymentBalance, overpaymentBalance } from '../../../../lib/money'
import { changeOrder, changeSpecialAccess, reopenOrder } from '../actions'
import { dateInIndia, dateTimeInIndia, indiaLocalInput } from '../../../../lib/dates'
import { OrderCouponForm } from './coupon-form'
import { CloseOrderForm } from './close-form'
import { orderNumber } from '../../../../lib/order-number'
import { PurchaseAccess } from '../../../purchase-access'
import { Icon } from '../../../icons'
import { accessSummary, batchDates, classDays, classTimes } from '../../../course-schedule'
import { paymentDetails } from '../../../../lib/platform-payment'

export async function generateMetadata({ params }) {
  const { order } = await params
  return { title: isRecordId(order) ? 'Order ' + orderNumber(order) : 'Page not found' }
}

export default async function OrderPage({ params, searchParams }) {
  const settings = await platformSettings()
  const { brand } = settings
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client, user, role } = await requireLearnerSession()
  const entry = await client.from('course_orders')
    .select('id,learner_id,course_id,lesson_id,item_title,status,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,received_paise,refunded_paise,placed_at,paid_at,approved_at,closed_at,close_reason,payment_due_at,cancellation_requested_at,cancellation_request_reason,courses(title,access_mode,access_until,access_after_end_days,default_access_days),course_batches(name,starts_on,ends_on,class_days,class_starts,class_ends)')
    .eq('id', order).maybeSingle()
  if (entry.error) throw new Error('Order could not load')
  if (!entry.data) notFound()
  const data = entry.data
  const finance = role === 'super_admin'
  const { status } = await searchParams
  const [ledger, people, history, specialAccess] = finance ? await Promise.all([
    readBankLedger(client, order),
    client.rpc('staff_people', { ids: [data.learner_id] }),
    client.from('staff_audit_log').select('id,recorded_at,changes').eq('resource', 'course_orders').eq('subject_id', order).order('recorded_at'),
    data.lesson_id ? client.from('special_lesson_access').select('expires_at,revoked_at').eq('order_id', order).maybeSingle() : null,
  ]) : []
  const person = people?.data?.[0]
  const courseAccess = data.learner_id === user.id && data.status === 'approved'
    ? (await (data.lesson_id ? client.rpc('has_lesson_access', { course: data.course_id, lesson: data.lesson_id })
      : client.rpc('has_course_access', { course: data.course_id }))).data : null
  const balance = underpaymentBalance(data)
  const excess = overpaymentBalance(data)
  const pending = data.status === 'pending'
  const windowOpen = !data.cancellation_requested_at && Date.parse(data.payment_due_at) > Date.now()
  const paymentOpen = pending && windowOpen
  const ownsOrder = role === 'learner' && data.learner_id === user.id
  const lessonTerms = ownsOrder && (pending || balance > 0) && data.lesson_id
    ? await client.rpc('learner_lesson_outline', { course: data.course_id }).eq('id', data.lesson_id).maybeSingle() : null
  const payable = pending && !data.paid_at ? data.amount_paise : balance
  const canPay = ownsOrder && windowOpen && payable > 0 && (!data.lesson_id || lessonTerms?.data)
  const replaced = data.status === 'cancelled' &&
    ['Payment window lapsed, order re-priced', 'Earlier order payment verified'].includes(data.close_reason)
  const earlierTotals = [...new Set(history?.data?.filter(event => event.changes.state === 'Coupon applied to unpaid order')
    .map(event => event.changes.before?.amount_paise).filter(total => Number.isInteger(total) && total > 0 && total !== data.amount_paise))]
  const { received, refunded, held } = orderPayments(data)
  const difference = held - data.amount_paise
  const needsReconciliation = data.status === 'paid' && difference !== 0
  const reopen = reopenOrder.bind(null, order, data.course_id, data.lesson_id)
  const accessLink = data.lesson_id ? `/courses/${data.course_id}/lessons/${data.lesson_id}` : `/courses/${data.course_id}`
  // An order waiting for approval opens on its bank details and the Approve button; its other details follow.
  const toApprove = finance && data.status === 'paid'
  const learnerLine = finance && <>Learner <Link href={`/dashboard/learners/${data.learner_id}`}>{person?.full_name || person?.email || 'Open learner record'}</Link>
        {person?.full_name && <> · {person.email}</>}</>
  const notices = <>
      {status === 'saved' && <p className="notice" role="status">Order updated.</p>}
      {status === 'coupon-applied' && <p className="notice" role="status">Coupon applied.</p>}
      {status === 're-priced' && <p className="notice" role="status">Your previous payment window expired. Review the new total before paying. If you already sent money, share your bank reference and original order number with <Link href="/contact">{brand.short}</Link>.</p>}
      {status === 'requested' && <p className="notice" role="status">{brand.short} will check for payment before closing this order.</p>}
      {status === 'bank-date' && <p className="notice" role="status">The bank date must be on or after the order date.</p>}
      {status === 'bank-reference' && <p className="notice" role="status">That bank reference is already recorded. Check the statement and ledger for the correct transaction.</p>}
      {status === 'refund-credit' && <p className="notice" role="status">Choose the original bank credit below to record a refund.</p>}
      {status === 'refund-amount' && <p className="notice" role="status">Check the selected credit, its remaining balance and the refund date on the bank statement.</p>}
      {status === 'reconciliation' && <p className="notice" role="status">Reconcile the verified amount before approving access.</p>}
      {status === 'course-inactive' && <p className="notice" role="status">The learner needs active course access before the lesson can be unlocked.</p>}
      {status === 'special-access-error' && <p className="notice" role="status">The date must fit within the learner’s course access period.</p>}
      {(status === 'error' || status === 'invalid') && <p className="notice" role="status">The update could not be saved. Check the details and current order stage.</p>}
  </>
  const credit = finance && <details open={pending || undefined} className="subsection">
        <summary>{received > 0 ? 'Record another bank credit' : 'Record a bank credit'}</summary>
        {replaced && <p className="notice">Use this order if the bank credit quotes this reference. Recording it can close the unpaid replacement.</p>}
        <p className="hint">Enter the actual amount and unique reference from the bank statement.</p>
        {earlierTotals.length > 0 && <p className="hint">Earlier totals for this order {earlierTotals.map(total => formatInr(total)).join(', ')}.</p>}
        <BankForm order={order} kind="payment" amount={received === 0 ? data.amount_paise : undefined} earliestDate={indiaLocalInput(data.placed_at).slice(0, 10)} />
      </details>
  const bankLedger = finance && <>
      {ledger.error && <p className="notice">Ledger entries could not be loaded.</p>}
      {ledger.data?.length > 0 && <BankLedger order={order} events={ledger.data} approved={data.status === 'approved'} />}
  </>
  const reconciliation = finance && <section className="panel editor-panel">
      <h2>Bank reconciliation</h2>
      {toApprove && <>
        <p>{learnerLine} · Order total <strong>{formatInr(data.amount_paise)}</strong> · Net received <strong>{formatInr(held)}</strong></p>
        {notices}
        {bankLedger}
      </>}
      {!toApprove && credit}
      {needsReconciliation && difference > 0 && <p className="notice">
        Net received {formatInr(held)} exceeds the order total by {formatInr(difference)}. Record any excess refund against the original credit before approving access.
      </p>}
      {needsReconciliation && difference < 0 && <p className="notice">
        The order is short by {formatInr(-difference)}. Record a verified balance payment or record a refund of an incorrect transfer.
      </p>}
      {data.status === 'paid' && !needsReconciliation && <form className="subsection" action={changeOrder.bind(null, order, 'approve')}>
        <button className="button">{data.lesson_id ? 'Approve lesson access' : 'Approve course access'}</button>
      </form>}
      {specialAccess?.data && !specialAccess.data.revoked_at && <details className="subsection"><summary>Manage special lesson access</summary>
        <form action={changeSpecialAccess.bind(null, order, false)}>
          <DateField label="Last day of access (IST)" name="expiry" required
            defaultValue={indiaLocalInput(specialAccess.data.expires_at).slice(0, 10)} />
          <label>Reason<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">Save access expiry</button>
        </form>
        <form className="subsection" action={changeSpecialAccess.bind(null, order, true)}>
          <label>Reason for revoking<textarea name="reason" maxLength={500} required rows={2} /></label>
          <button className="button">Revoke lesson access</button>
        </form>
      </details>}
      {toApprove ? credit : bankLedger}
      {history.data?.length > 0 && <details><summary>Order status history</summary><ol>{history.data.map(event =>
        <li key={event.id}>{dateTimeInIndia(event.recorded_at)} IST · {event.changes.state || orderStatus[event.changes.after] || 'Order updated'}</li>)}</ol></details>}
    </section>
  return <main id="main" className={toApprove ? 'shell order-review' : 'shell'}>
    <p className="crumbs"><Link href="/dashboard/orders">All orders</Link></p>
    <h1>{data.item_title || data.courses?.title || 'Course order'}</h1>
    {data.lesson_id && <p>Special lesson in {data.courses?.title}</p>}
    {data.course_batches && <p className="hint">Batch: <strong>{data.course_batches.name}</strong> · {batchDates(data.course_batches)} · {classDays(data.course_batches.class_days)} · {classTimes(data.course_batches.class_starts, data.course_batches.class_ends)}</p>}
    {toApprove && reconciliation}
    <section className="panel">
      <div className="order-heading">
        <h2>{orderDisplayStatus(data)}</h2>
        <strong>{formatInr(data.amount_paise)}</strong>
      </div>
      {!finance && data.status === 'paid' && difference === 0 && <p role="status">Your payment is verified. {brand.short} will approve access separately.</p>}
      {!finance && (paymentOpen || (balance > 0 && windowOpen)) && <p>Payment window ends <time dateTime={data.payment_due_at}>{dateTimeInIndia(data.payment_due_at)} IST</time>.</p>}
      {finance && !toApprove && <p>{learnerLine}</p>}
      <dl className="order-summary">
        <div><dt>Order number</dt><dd>{orderNumber(order)}</dd></div>
        <div><dt>Placed</dt><dd><time dateTime={data.placed_at}>{dateTimeInIndia(data.placed_at)} IST</time></dd></div>
        {data.subtotal_paise != null && <>
          <div><dt>Price before discount</dt><dd>{formatInr(data.subtotal_paise)}</dd></div>
          {data.coupon_code && <div><dt>Coupon {data.coupon_code}</dt><dd>Discount {formatInr(data.discount_paise)}</dd></div>}
          <div><dt>Tax</dt><dd>{formatInr(data.tax_paise)}</dd></div>
        </>}
        <div className="order-total"><dt>Total</dt><dd>{formatInr(data.amount_paise)}</dd></div>
      </dl>
      {data.subtotal_paise == null && data.tax_paise > 0 && <p>Price {formatInr(data.amount_paise - data.tax_paise)} · Tax {formatInr(data.tax_paise)}</p>}
      {data.amount_paise === 0 && <p>No payment required.</p>}
      {data.paid_at && <p>Verified amount received <strong>{formatInr(received)}</strong></p>}
      {refunded > 0 && <p>Refunded {formatInr(refunded)} · Net received {formatInr(held)}</p>}
      {balance > 0 && <p>Outstanding balance <strong>{formatInr(balance)}</strong></p>}
      {excess > 0 && <p>Excess received <strong>{formatInr(excess)}</strong>. Contact {brand.short} to reconcile this payment.</p>}
      {data.paid_at && <p>First payment verified on <time dateTime={data.paid_at}>{dateInIndia(data.paid_at)}</time></p>}
      {data.paid_at && <p className="invoice-actions">
        <a className="button invoice-button" href={`/dashboard/orders/${order}/invoice`} download><Icon name="download" />Download invoice (PDF)</a>
        <Link href={`/dashboard/orders/${order}/receipt`}>View payment acknowledgement</Link></p>}
      {courseAccess && <Link href={accessLink}>{data.lesson_id ? 'Open lesson' : 'Open course'}</Link>}
      {!finance && data.status === 'approved' && !courseAccess && <p>Access has ended. <Link href={`/courses/${data.course_id}`}>Check your options on the course page</Link>.</p>}
      {data.closed_at && <p>Closed {dateTimeInIndia(data.closed_at)} IST · {data.close_reason}</p>}
      {!toApprove && notices}
      {pending && (!data.lesson_id && ['date', 'batch_end'].includes(data.courses?.access_mode)
        ? <p className="hint">{accessSummary(data.courses)}</p>
        : <PurchaseAccess days={data.lesson_id ? lessonTerms?.data?.special_access_days : data.courses?.default_access_days}
          special={Boolean(data.lesson_id)} courseExpiry={lessonTerms?.data?.course_expires_at} />)}
      {ownsOrder && windowOpen && payable > 0 && data.lesson_id && !lessonTerms?.data && <p className="notice">
        {lessonTerms?.error ? 'The lesson access terms could not be loaded. Refresh before paying.' : 'Active course access is required before paying for this special lesson.'}
      </p>}
      {!finance && (pending || replaced) && !data.paid_at && <p className="notice">
        Change or reopen an order only before paying. If you already sent money, share the bank transaction reference and order number with <Link href="/contact">{brand.short}</Link>.
      </p>}
      {canPay && pending && <OrderCouponForm order={order} />}
      {canPay && <PaymentInstructions settings={settings} amount={payable} />}
      {ownsOrder && balance > 0 && !canPay && <p className="notice">
        Share your order number and payment reference with <Link href="/contact">{brand.short}</Link> to confirm how to pay the balance.
      </p>}
      {!finance && pending && !paymentOpen && !data.cancellation_requested_at && data.learner_id === user.id &&
        <form action={reopen}><button className="button">Reopen payment window</button></form>}
      {data.cancellation_requested_at && <p>Cancellation requested · {data.cancellation_request_reason}</p>}
      {pending && (finance || (data.learner_id === user.id && !data.cancellation_requested_at)) && <details>
        <summary>{finance ? 'Close unpaid order' : 'Request cancellation'}</summary>
        {finance ? <p>Check the bank statement before closing this order.</p>
          : <p>{brand.short} will check for payment before closing this order.</p>}
        <CloseOrderForm order={order} outcome="cancelled" label="Cancellation reason" button={finance ? 'Confirm cancellation' : 'Request cancellation'} />
        {finance && <CloseOrderForm order={order} outcome="failed" label="Payment failure reason" button="Mark payment failed" className="subsection" />}
      </details>}
    </section>
    {!toApprove && reconciliation}
  </main>
}

function PaymentInstructions({ amount, settings }) {
  const { brand } = settings
  const { vpa, payee, image, original } = settings.unavailable ? {} : paymentDetails(settings)
  if (vpa && image) {
    return <section className="order-payment" aria-labelledby="upi-payment-heading">
      <div>
        <h3 id="upi-payment-heading">Pay {formatInr(amount)} by UPI</h3>
        <p>Scan the QR in your UPI app, {payee && <>check that the payee is <strong>{payee}</strong>, </>}and enter the exact amount above.</p>
        <p className="hint">UPI ID <code>{vpa}</code></p>
        <p>After paying, <Link href="/contact">send {brand.short}</Link> your UPI transaction reference (UTR) and the order number above. {brand.short} verifies the payment before approving access.</p>
      </div>
      <figure className="order-payment-qr">
        <div className="order-payment-qr-frame" data-uploaded={!original || undefined}>
          <img src={image} width={847} height={1600} alt={(original ? 'HDFC ' : '') + 'payment QR for ' + (payee || brand.legal)} />
        </div>
        <a href={original ? image : image + '?download=payment-qr'} download>Save QR image</a>
      </figure>
    </section>
  }
  return <p className="notice">{vpa
    ? <>Pay exactly {formatInr(amount)} to <strong>{vpa}</strong>{payee && <> ({payee})</>} using your UPI app. Share your order number and bank transaction reference with {brand.short} for verification.</>
    : <>Contact your {brand.short} coordinator for payment instructions and share the order number above.</>}</p>
}

async function readBankLedger(client, order) {
  const data = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const page = await client.from('bank_payment_events').select('id,kind,reference,amount_paise,recorded_at,reason,occurred_on,refund_of,funds_access')
      .eq('order_id', order).order('occurred_on').order('recorded_at').order('id').range(offset, offset + size - 1)
    if (page.error) return page
    data.push(...page.data)
    if (page.data.length < size) return { data }
  }
}

function BankLedger({ order, events, approved }) {
  const byId = new Map(events.map(event => [event.id, event]))
  const refunded = new Map()
  for (const event of events) {
    if (event.refund_of) refunded.set(event.refund_of, (refunded.get(event.refund_of) ?? 0) + event.amount_paise)
  }
  return <ul className="record-list">{events.map(event => {
    const payment = event.kind === 'payment'
    const balance = event.amount_paise - (refunded.get(event.id) ?? 0)
    return <li key={event.id}>
      <strong>{payment ? 'Payment' : 'Refund'} · {formatInr(event.amount_paise)}</strong>
      <p>{event.reference} · Bank statement date {dateInIndia(event.occurred_on)}</p>
      <p className="hint">Recorded {dateTimeInIndia(event.recorded_at)} IST</p>
      {event.refund_of && <p>Refund of {byId.get(event.refund_of)?.reference}</p>}
      {payment && approved && <p>{event.funds_access ? 'Funds this access' : 'Additional credit'}</p>}
      {event.reason && <p>{event.reason}</p>}
      {payment && balance > 0 && <details className="subsection">
        <summary>Record refund for {event.reference} · {formatInr(balance)} remaining</summary>
        <BankForm order={order} kind="refund" amount={balance} earliestDate={event.occurred_on} refundCredit={event.id} />
      </details>}
    </li>
  })}</ul>
}

function BankForm({ order, kind, amount, earliestDate, refundCredit }) {
  return <form className="subsection" action={changeOrder.bind(null, order, kind)}>
    {refundCredit && <input type="hidden" name="refundCredit" value={refundCredit} />}
    <label>{kind === 'payment' ? 'Verified amount received' : 'Amount already refunded'} in INR
      <input name="amount" type="number" min="0.01" step="0.01" max={kind === 'refund' ? amount / 100 : undefined}
        defaultValue={kind === 'payment' && amount ? amount / 100 : undefined} required />
    </label>
    <label>Bank transaction reference<input name="reference" required minLength={6} maxLength={80} /></label>
    <DateField label="Transaction date on the bank statement" name="bankDate" required min={earliestDate}
   max={indiaLocalInput(new Date()).slice(0, 10)} />
    <label>Verification or refund reason<textarea name="reason" rows={2} required maxLength={500} /></label>
    <button className="button">{kind === 'payment' ? 'Record verified payment' : 'Record refund'}</button>
  </form>
}
