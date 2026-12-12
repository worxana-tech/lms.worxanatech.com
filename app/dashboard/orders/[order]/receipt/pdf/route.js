import { platformSettings } from '../../../../../../lib/platform-settings'
import { isRecordId, requireLearnerSession } from '../../../../../../lib/course-access'
import { createPaymentPdf } from '../../../../../../lib/payment-pdf'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request, { params }) {
  const { order } = await params
  if (!isRecordId(order)) return new Response('Not found', { status: 404 })
  const { client } = await requireLearnerSession()
  const [{ data, error }, activity] = await Promise.all([
    client.from('course_orders')
      .select('id,item_title,lesson_id,status,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,received_paise,refunded_paise,paid_at,courses(title)')
      .eq('id', order).maybeSingle(),
    client.rpc('order_payment_activity', { order_reference: order }),
  ])
  if (error) return new Response('Receipt unavailable', { status: 503 })
  if (!data?.paid_at) return new Response('Not found', { status: 404 })
  if (activity.error) return new Response('Receipt unavailable', { status: 503 })
  const { brand, unavailable } = await platformSettings()
  if (unavailable) return new Response('Receipt unavailable', { status: 503 })
  let pdf
  try {
    pdf = await createPaymentPdf(data, activity.data || [], brand)
  } catch (error) {
    if (error.message === 'UNSUPPORTED_RECEIPT_TEXT') return new Response('This receipt contains characters unavailable in the downloadable PDF. Use Print or save as PDF on the receipt page.', { status: 422 })
    throw error
  }
  return new Response(pdf, { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="' + brand.filename.toLowerCase() + '-payment-' + order + '.pdf"',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
}
