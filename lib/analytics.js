import { isIsoDate } from './dates.js'

// Same shape check as lib/course-access isRecordId, which is server-only.
const isRecordId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

// Analytics filters live in the URL so a view can be shared. Every date is an IST calendar day.
export const RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'month', label: 'This month' },
  { value: 'custom', label: 'Custom dates' },
]
export const GRAINS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]

const TABS = ['overview', 'courses', 'quizzes', 'revenue']

const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
const addDays = (day, days) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10)

export function todayInIndia(now = Date.now()) {
  return indiaDay.format(new Date(now))
}

export function analyticsFilters(query = {}, now = Date.now()) {
  const text = key => (typeof query[key] === 'string' ? query[key] : '')
  const today = todayInIndia(now)
  const range = RANGES.some(item => item.value === text('range')) ? text('range') : '30'
  let from, to, invalid = false
  if (range === 'custom') {
    from = text('from')
    to = text('to')
    invalid = !isIsoDate(from) || !isIsoDate(to) || to < from || Date.parse(to) - Date.parse(from) > 400 * 86400000
    if (invalid) { from = addDays(today, -29); to = today }
  } else if (range === 'month') {
    from = today.slice(0, 8) + '01'
    to = today
  } else {
    to = today
    from = addDays(today, 1 - Number(range))
  }
  const course = isRecordId(text('course')) ? text('course') : null
  const batch = course && isRecordId(text('batch')) ? text('batch') : null
  const grain = GRAINS.some(item => item.value === text('grain')) ? text('grain') : 'day'
  const tab = TABS.includes(text('tab')) ? text('tab') : 'overview'
  return { range, from, to, course, batch, grain, tab, invalid, days: Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 }
}

// The URL for these filters with some values changed. Defaults are left out to keep links short.
export function analyticsHref(filters, changes = {}, path = '/dashboard/analytics') {
  const next = { ...filters, ...changes }
  const params = new URLSearchParams()
  if (next.range !== '30') params.set('range', next.range)
  if (next.range === 'custom') { params.set('from', next.from); params.set('to', next.to) }
  if (next.course) params.set('course', next.course)
  if (next.batch) params.set('batch', next.batch)
  if (next.tab !== 'overview') params.set('tab', next.tab)
  if (next.grain && next.grain !== 'day') params.set('grain', next.grain)
  if (next.table) params.set('table', next.table)
  if (next.page > 1) params.set('page', String(next.page))
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

export function rpcFilters(filters) {
  return { from_date: filters.from, to_date: filters.to, course: filters.course, batch: filters.batch }
}

// Change against the previous period of the same length, as a whole percent or points for rates.
export function change(current, previous, { points = false } = {}) {
  if (current == null || previous == null) return null
  const now = Number(current)
  const before = Number(previous)
  if (points) return Math.round((now - before) * 10) / 10
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 100)
}

const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const dayLabel = day => shortDay.format(new Date(day + 'T00:00:00Z'))
export const monthLabel = day => monthName.format(new Date(day + 'T00:00:00Z'))

export function periodLabel(filters) {
  return filters.from === filters.to ? dayLabel(filters.from) : `${dayLabel(filters.from)} – ${dayLabel(filters.to)}`
}

// Which x-axis labels to draw, and how to anchor them, so none overlap or run past the chart's edges.
// A label is drawn only where it changes from the previous point, crowded labels are skipped, and the
// last one is always kept. Widths are estimated in viewBox units (about 6.6 per character at 12px).
export function axisLabels(labels, xs, { width, charWidth = 6.6, gap = 10, edge = 2 } = {}) {
  const box = index => {
    const size = String(labels[index]).length * charWidth
    const x = xs[index]
    const anchor = x - size / 2 < edge ? 'start' : x + size / 2 > width - edge ? 'end' : 'middle'
    const left = anchor === 'start' ? x : anchor === 'end' ? x - size : x - size / 2
    return { index, x, anchor, left, right: left + size }
  }
  const candidates = labels.map((label, index) => index).filter(index => index === 0 || labels[index] !== labels[index - 1])
  const kept = []
  for (const index of candidates) {
    const item = box(index)
    if (!kept.length || item.left >= kept.at(-1).right + gap) kept.push(item)
  }
  const last = candidates.at(-1)
  if (last != null && kept.at(-1)?.index !== last) {
    const item = box(last)
    while (kept.length && kept.at(-1).right + gap > item.left) kept.pop()
    kept.push(item)
  }
  return kept.map(({ index, x, anchor }) => ({ index, x, anchor }))
}
