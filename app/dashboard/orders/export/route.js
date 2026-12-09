import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../../lib/course-access'

export async function GET() {
  const { client, role } = await requireCourseStaff()
  if (role !== 'super_admin') notFound()
  const entries = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.from('bank_payment_events')
      .select('id,order_id,kind,reference,amount_paise,recorded_at,recorded_by').order('recorded_at').order('id')
      .range(offset, offset + size - 1)
    if (error) return new Response('The bank ledger could not be exported.', { status: 503 })
    entries.push(...data.map(event => [event.id, event.order_id, event.kind, event.reference,
      event.amount_paise, event.recorded_at, event.recorded_by].join(',')))
    if (data.length < size) break
  }
  return new Response(['event_id,order_id,kind,reference,amount_paise,recorded_at,recorded_by', ...entries].join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="worxana-bank-ledger.csv"',
      'Cache-Control': 'private, no-store',
    },
  })
}
