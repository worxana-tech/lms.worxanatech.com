import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../../lib/course-access'
import { csvCell, financeFilters } from '../../../../lib/finance'

export async function GET(request) {
  const { client, role } = await requireCourseStaff()
  if (role !== 'super_admin') notFound()
  const { args, invalid } = financeFilters(Object.fromEntries(new URL(request.url).searchParams))
  if (invalid) return new Response('Check the export filters.', { status: 400 })
  const columns = ['id', 'order_id', 'course_id', 'course_title', 'learner_id', 'learner_name', 'learner_email',
    'kind', 'bank_reference', 'amount_paise', 'occurred_on', 'recorded_at', 'recorded_by', 'reason']
  const entries = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.rpc('finance_dated_ledger', args).order('occurred_on').order('recorded_at').order('id')
      .range(offset, offset + size - 1)
    if (error) return new Response('The bank ledger could not be exported.', { status: 503 })
    entries.push(...data.map(event => columns.map(column => csvCell(event[column])).join(',')))
    if (data.length < size) break
  }
  return new Response([columns.join(','), ...entries].join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="worxana-bank-ledger.csv"',
      'Cache-Control': 'private, no-store',
    },
  })
}
