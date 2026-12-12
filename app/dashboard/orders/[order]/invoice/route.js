import { platformSettings } from '../../../../../lib/platform-settings'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { dateInIndia } from '../../../../../lib/dates'
import { buildInvoicePdf, invoiceIssuer } from '../../../../../lib/invoice'
import { printableName } from '../../../../../lib/pdf-text'

// GET /dashboard/orders/:order/invoice -> PDF invoice for a verified (paid) order.
// Row-level security decides who can read the order, exactly as on the order and receipt pages.
export async function GET(_request, { params }) {
  const { order } = await params
  if (!isRecordId(order)) return notFound()
  const { client, user } = await requireLearnerSession()
  const [{ data, error }, activity] = await Promise.all([
    client.from('course_orders')
      .select('id,learner_id,lesson_id,item_title,status,subtotal_paise,coupon_code,discount_paise,amount_paise,tax_paise,received_paise,refunded_paise,paid_at,courses(title)')
      .eq('id', order).maybeSingle(),
    client.rpc('order_payment_activity', { order_reference: order }),
  ])
  if (error) return new Response('The invoice could not be generated. Try again shortly.', { status: 503 })
  if (!data?.paid_at) return notFound()
  if (activity.error) return new Response('The invoice could not be generated. Try again shortly.', { status: 503 })
  if (!printableName(data.item_title || data.courses?.title || 'Course order')) {
    return new Response('This course title cannot be displayed in this PDF. Use Print or save as PDF on the payment acknowledgement.', { status: 422 })
  }

  let learner = { name: null, email: null }
  if (data.learner_id === user.id) {
    learner = { name: user.user_metadata?.full_name?.trim() || null, email: user.email }
  } else {
    const person = await client.rpc('staff_people', { ids: [data.learner_id] })
    const row = person.data?.[0]
    learner = { name: row?.full_name || null, email: row?.email || null }
  }

  const settings = await platformSettings()
  if (settings.unavailable) return new Response('Invoice unavailable', { status: 503 })
  const { brand } = settings
  const now = new Date()
  const course = data.courses?.title
  const { bytes, number } = await buildInvoicePdf({
    issuer: invoiceIssuer(process.env, settings),
    order: {
      ...data,
      title: data.item_title || course || 'Course order',
      subtitle: data.lesson_id ? `Special lesson in ${course ?? 'a ' + brand.short + ' course'}` : 'Online course enrolment',
      paid_on: dateInIndia(data.paid_at),
      generated_on: dateInIndia(now),
    },
    learner: learner.name || learner.email ? learner : { name: 'Learner', email: null },
    payments: (activity.data ?? []).map(event => ({
      date: dateInIndia(event.occurred_on), kind: event.kind, amount_paise: event.amount_paise,
    })),
    now,
  })
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${brand.filename}-Invoice-${number.replaceAll('/', '-')}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function notFound() {
  return new Response('Invoice not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
}
