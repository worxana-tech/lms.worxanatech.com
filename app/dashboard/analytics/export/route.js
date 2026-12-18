import { notFound } from 'next/navigation'
import { requireCourseStaff } from '../../../../lib/course-access'
import { analyticsFilters, rpcFilters } from '../../../../lib/analytics'
import { csvCell } from '../../../../lib/finance'
import { indiaTimestamp } from '../../../../lib/dates'
import { platformSettings } from '../../../../lib/platform-settings'

export const dynamic = 'force-dynamic'

const rupees = paise => (Number(paise ?? 0) / 100).toFixed(2)

// Each table on the Analytics page, with the function that counts it and the columns it exports.
const TABLES = {
  quizzes: { rpc: 'analytics_assessments', pick: data => data.quizzes,
    columns: ['quiz_id', 'quiz_title', 'kind', 'course_id', 'course_title', 'attempts', 'pass_rate', 'average_score', 'average_seconds'] },
  hardest: { rpc: 'analytics_assessments', pick: data => data.hardest,
    columns: ['question', 'prompt', 'quiz', 'quiz_title', 'course', 'answered', 'percent_correct'] },
  'practice-sets': { rpc: 'analytics_assessments', pick: data => data.practice_sets,
    columns: ['quiz_id', 'quiz_title', 'practice_topic', 'attempts', 'accuracy'] },
  'practice-topics': { rpc: 'analytics_assessments', pick: data => data.practice_topics, columns: ['topic', 'attempts', 'accuracy'] },
  attendance: { rpc: 'analytics_attendance', pick: data => data,
    columns: ['lesson', 'title', 'course', 'course_title', 'starts_at', 'marked', 'present', 'rate'],
    shape: row => ({ ...row, starts_at: indiaTimestamp(row.starts_at) }) },
  learners: { rpc: 'analytics_learners', pick: data => data.rows, extra: { row_limit: 10000, row_offset: 0 },
    columns: ['learner_id', 'learner_name', 'email', 'course_id', 'course_title', 'progress', 'last_active', 'quiz_average', 'attendance',
      'failed_quiz', 'needs_attention'],
    shape: row => ({ ...row, last_active: indiaTimestamp(row.last_active) }) },
  'revenue-series': { rpc: 'analytics_revenue', owner: true, pick: data => data.series, columns: ['bucket', 'collected_inr', 'refunded_inr'],
    shape: row => ({ ...row, collected_inr: rupees(row.gross), refunded_inr: rupees(row.refunds) }) },
  'revenue-courses': { rpc: 'analytics_revenue', owner: true, pick: data => data.courses,
    columns: ['course', 'title', 'collected_inr', 'refunded_inr'],
    shape: row => ({ ...row, collected_inr: rupees(row.gross), refunded_inr: rupees(row.refunds) }) },
  'revenue-coupons': { rpc: 'analytics_revenue', owner: true, pick: data => data.coupons, columns: ['code', 'uses', 'discount_inr'],
    shape: row => ({ ...row, discount_inr: rupees(row.discount) }) },
}

export async function GET(request) {
  const query = Object.fromEntries(new URL(request.url).searchParams)
  const table = TABLES[query.table]
  if (!table) notFound()
  const { client, role } = await requireCourseStaff()
  if (table.owner && role !== 'super_admin') notFound()
  const filters = analyticsFilters(query)
  if (filters.invalid) return new Response('Check the export dates.', { status: 400 })
  const args = { ...rpcFilters(filters), ...(table.extra ?? {}), ...(table.rpc === 'analytics_revenue' ? { grain: filters.grain } : {}) }
  const { data, error } = await client.rpc(table.rpc, args)
  if (error) return new Response('This table could not be exported.', { status: error.code === '22023' ? 400 : 503 })
  const rows = (table.pick(data) ?? []).map(row => (table.shape ? table.shape(row) : row))
  const { brand } = await platformSettings()
  const body = [table.columns.join(','), ...rows.map(row => table.columns.map(column => csvCell(row[column])).join(','))].join('\r\n')
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${brand.filename.toLowerCase()}-${query.table}-${filters.from}-to-${filters.to}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
