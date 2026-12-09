import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { formatInr } from '../../../../../lib/money'
import { PrintCertificate as PrintDocument } from '../../../certificates/[certificate]/print'

export default async function OrderReceipt({ params }) {
  const { order } = await params
  if (!isRecordId(order)) notFound()
  const { client } = await requireLearnerSession()
  const { data, error } = await client.from('course_orders')
    .select('id,item_title,lesson_id,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,received_paise,refunded_paise,paid_at,courses(title)').eq('id', order).maybeSingle()
  if (error || !data?.paid_at) notFound()
  return <main id="main" className="shell workspace-page">
    <p className="no-print"><Link href={`/dashboard/orders/${order}`}>← Back to order</Link></p>
    <article className="panel">
      <p className="eyebrow">Worxana Technologies</p>
      <h1>Payment acknowledgement</h1>
      <p>{data.item_title || data.courses?.title || 'Course order'}{data.lesson_id && <> · Special lesson in {data.courses?.title}</>}</p>
      <p>Order <code>{data.id}</code></p>
      <p>Verified on <time dateTime={data.paid_at}>{data.paid_at.slice(0, 10)}</time></p>
      <p>Amount received <strong>{formatInr(data.received_paise ?? data.amount_paise)}</strong></p>
      {data.received_paise != null && data.received_paise !== data.amount_paise && <p>Order total {formatInr(data.amount_paise)}</p>}
      {data.coupon_code && <p>Coupon {data.coupon_code} · Discount {formatInr(data.discount_paise)}</p>}
      {data.tax_paise > 0 && <p>Tax {formatInr(data.tax_paise)}</p>}
      {data.refunded_paise > 0 && <p>Refund recorded <strong>{formatInr(data.refunded_paise)}</strong></p>}
      <p className="hint">Bank payment acknowledgement. Contact Worxana for a tax invoice.</p>
    </article>
    <div className="account-links no-print"><PrintDocument /></div>
  </main>
}
