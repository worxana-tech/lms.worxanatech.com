import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { formatInr, orderStatus } from '../../../../lib/money'
import { changeOrder } from '../actions'

export default async function OrderPage({ params, searchParams }) {
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client, user } = await requireLearnerSession()
  const [entry, profile] = await Promise.all([
    client.from('course_orders').select('id,course_id,status,amount_paise,refunded_paise,paid_at,approved_at,courses(title)')
      .eq('id', order).maybeSingle(),
    client.from('profiles').select('role').eq('id', user.id).single(),
  ])
  if (entry.error) throw new Error('Order could not load')
  if (!entry.data) notFound()
  const data = entry.data
  const finance = profile.data?.role === 'super_admin'
  const { status } = await searchParams
  const ledger = finance && await client.from('bank_payment_events')
    .select('id,kind,reference,amount_paise,recorded_at').eq('order_id', order).order('recorded_at')
  const vpa = process.env.UPI_PAYEE_VPA
  const showVpa = vpa && /^[A-Za-z0-9._-]+@[A-Za-z0-9_-]+$/.test(vpa)
  return <main id="main" className="shell">
    <p><Link href="/dashboard/orders">All orders</Link></p>
    <h1>{data.courses?.title || 'Course order'}</h1>
    <section className="panel">
      <h2>{orderStatus[data.status]}</h2>
      <p>Order reference <code>{order}</code></p>
      <p>Total {formatInr(data.amount_paise)}</p>
      {data.refunded_paise > 0 && <p>Refunded {formatInr(data.refunded_paise)}</p>}
      {data.paid_at && <p>Payment confirmed <time dateTime={data.paid_at}>{data.paid_at.slice(0, 10)}</time></p>}
      {data.paid_at && <p><Link href={`/dashboard/orders/${order}/receipt`}>View payment acknowledgement</Link></p>}
      {data.status === 'approved' && <Link href={`/courses/${data.course_id}`}>Open course</Link>}
      {!finance && data.status === 'pending' && <p className="notice">{showVpa
        ? <>Pay exactly {formatInr(data.amount_paise)} to <strong>{vpa}</strong> using your UPI app. Share your order reference and bank transaction reference with Worxana for verification.</>
        : 'Contact your Worxana coordinator for payment instructions and share the order reference above.'}</p>}
    </section>
    {finance && <section className="panel editor-panel">
      <h2>Bank reconciliation</h2>
      {status === 'saved' && <p className="notice" role="status">Order updated.</p>}
      {(status === 'error' || status === 'invalid') && <p className="notice" role="status">The update could not be saved. Check the amount, bank reference and order stage.</p>}
      {data.status === 'pending' && <BankForm order={order} kind="payment" amount={data.amount_paise} />}
      {data.status === 'paid' && <form className="subsection" action={changeOrder.bind(null, order, 'approve')}>
        <button className="button">Approve course access</button>
      </form>}
      {['paid', 'approved'].includes(data.status) && <BankForm order={order} kind="refund" amount={data.amount_paise - data.refunded_paise} />}
      {ledger.error && <p className="notice">Ledger entries could not be loaded.</p>}
      {ledger.data?.length > 0 && <ul>{ledger.data.map(event =>
        <li key={event.id}><strong>{event.kind === 'payment' ? 'Payment' : 'Refund'}</strong><p>{formatInr(event.amount_paise)} · {event.reference}</p></li>)}</ul>}
    </section>}
  </main>
}

function BankForm({ order, kind, amount }) {
  return <form className="subsection" action={changeOrder.bind(null, order, kind)}>
    <label>{kind === 'payment' ? 'Verified amount received' : 'Amount already refunded'} in INR
      <input name="amount" type="number" min="0.01" step="0.01" max={amount / 100}
        defaultValue={kind === 'payment' ? amount / 100 : undefined} required />
    </label>
    <label>Bank transaction reference<input name="reference" required minLength={6} maxLength={80} /></label>
    <button className="button">{kind === 'payment' ? 'Record verified payment' : 'Record refund'}</button>
  </form>
}
