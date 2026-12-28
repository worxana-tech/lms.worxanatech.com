import { platformSettings } from '../../../../../lib/platform-settings'
import { BrandMark } from '../../../../site-header'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { formatInr, orderPayments } from '../../../../../lib/money'
import { dateInIndia } from '../../../../../lib/dates'
import { PrintCertificate as PrintDocument } from '../../../certificates/[certificate]/print'
import { Icon } from '../../../../icons'
import { orderNumber } from '../../../../../lib/order-number'

export const metadata = { title: 'Payment acknowledgement' }

export default async function OrderReceipt({ params }) {
  const { brand } = await platformSettings()
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client } = await requireLearnerSession()
  const [{ data, error }, activity] = await Promise.all([
    client.from('course_orders')
      .select('id,item_title,lesson_id,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,received_paise,refunded_paise,paid_at,courses(title)').eq('id', order).maybeSingle(),
    client.rpc('order_payment_activity', { order_reference: order }),
  ])
  if (error || !data?.paid_at) notFound()
  if (activity.error) throw new Error('The payment acknowledgement could not be loaded')
  const { received, refunded, held } = orderPayments(data)
  return <main id="main" className="shell workspace-page">
    <p className="no-print"><Link href={`/dashboard/orders/${order}`}>← Back to order</Link></p>
    <article className="panel">
      <BrandMark /><p className="eyebrow">{brand.organisation}</p>
      <h1>Payment acknowledgement</h1>
      <p>{data.item_title || data.courses?.title || 'Course order'}{data.lesson_id && <> · Special lesson in {data.courses?.title}</>}</p>
      <p>Order {orderNumber(data.id)}</p>
      <p>First payment verified on <time dateTime={data.paid_at}>{dateInIndia(data.paid_at)}</time></p>
      <p>Order total {formatInr(data.amount_paise)}</p>
      <p>Amount received <strong>{formatInr(received)}</strong></p>
      {data.coupon_code && <p>Coupon {data.coupon_code} · Discount {formatInr(data.discount_paise)}</p>}
      {data.tax_paise > 0 && <p>Tax {formatInr(data.tax_paise)}</p>}
      {refunded > 0 && <p>Refunded <strong>{formatInr(refunded)}</strong> · Net received {formatInr(held)}</p>}
      {activity.data?.length > 0 && <section>
        <h2>Bank transactions</h2>
        <ul>{activity.data.map(event => <li key={event.id}>
          <strong>{event.kind === 'payment' ? 'Payment' : 'Refund'} · {formatInr(event.amount_paise)}</strong>
          <p>Bank statement date <time dateTime={event.occurred_on}>{dateInIndia(event.occurred_on)}</time></p>
          <p>Verified on <time dateTime={event.recorded_at}>{dateInIndia(event.recorded_at)}</time></p>
        </li>)}</ul>
      </section>}
      <p className="hint">Bank payment acknowledgement. Contact {brand.short} for a tax invoice.</p>
    </article>
    <div className="account-links no-print"><a className="button button-link" href={`/dashboard/orders/${order}/receipt/pdf`}>Download payment receipt PDF</a><a className="button invoice-button" href={`/dashboard/orders/${order}/invoice`} download><Icon name="download" />Download invoice PDF</a><PrintDocument /></div>
  </main>
}
