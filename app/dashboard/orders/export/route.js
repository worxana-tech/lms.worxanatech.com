import { platformSettings } from '../../../../lib/platform-settings'
import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../../lib/course-access'
import { csvCell, financeFilters, financeLedger, resolveSearch } from '../../../../lib/finance'
import { indiaTimestamp } from '../../../../lib/dates'

export async function GET(request) {
  const { brand } = await platformSettings()
  const { client, role } = await requireCourseStaff()
  if (role !== 'super_admin') notFound()
  const filters = financeFilters(Object.fromEntries(new URL(request.url).searchParams))
  // The ledger does not know cancellation requests, so it refuses them instead of exporting every pending order.
  if (filters.invalid || filters.cancelling) return new Response('Check the export filters.', { status: 400 })
  const matching = await resolveSearch(client, filters)
  if (matching.tooMany) return new Response('Too many orders match. Type more of the reference.', { status: 400 })
  if (matching.failed) return new Response('The bank ledger could not be exported.', { status: 503 })
  const columns = ['id', 'order_id', 'course_id', 'course_title', 'learner_id', 'learner_name', 'learner_email',
    'kind', 'bank_reference', 'amount_inr', 'occurred_on', 'recorded_at', 'recorded_by_name', 'recorded_by', 'reason',
    'purchase_type', 'item_title', 'lesson_id', 'refund_of_reference']
  const entries = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const { data, error } = await financeLedger(client, matching).order('occurred_on').order('recorded_at').order('id')
      .range(offset, offset + size - 1)
    if (error) return new Response('The bank ledger could not be exported.', { status: 503 })
    const ids = [...new Set(data.map(event => event.recorded_by).filter(Boolean))]
    const staff = ids.length ? await client.rpc('staff_people', { ids }) : { data: [] }
    if (staff.error) return new Response('The bank ledger recorder names could not be exported.', { status: 503 })
    const names = new Map(staff.data.map(person => [person.id, person.full_name || person.email]))
    entries.push(...data.map(event => {
      const row = { ...event, amount_inr: (event.amount_paise / 100).toFixed(2), recorded_at: indiaTimestamp(event.recorded_at),
        recorded_by_name: names.get(event.recorded_by), purchase_type: event.lesson_id ? 'Special lesson' : 'Course' }
      return columns.map(column => csvCell(row[column])).join(',')
    }))
    if (data.length < size) break
  }
  return new Response([columns.join(','), ...entries].join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + brand.filename.toLowerCase() + '-bank-ledger.csv"',
      'Cache-Control': 'private, no-store',
    },
  })
}
