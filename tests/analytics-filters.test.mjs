import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyticsFilters, analyticsHref, change, todayInIndia } from '../lib/analytics.js'

// 17 Dec 2026, 20:00 UTC is already 18 Dec in India: periods follow the IST calendar day.
const lateEvening = Date.parse('2026-12-17T20:00:00Z')
const course = '00000000-0000-4000-9200-000000000005'

test('periods are IST calendar days and default to the last 30 days', () => {
  assert.equal(todayInIndia(lateEvening), '2026-12-18')
  assert.deepEqual(pick(analyticsFilters({}, lateEvening)), { range: '30', from: '2026-11-19', to: '2026-12-18', days: 30 })
  assert.deepEqual(pick(analyticsFilters({ range: '7' }, lateEvening)), { range: '7', from: '2026-12-12', to: '2026-12-18', days: 7 })
  assert.deepEqual(pick(analyticsFilters({ range: 'month' }, lateEvening)), { range: 'month', from: '2026-12-01', to: '2026-12-18', days: 18 })
})

test('custom ranges are checked, and a batch needs its course', () => {
  const custom = analyticsFilters({ range: 'custom', from: '2026-01-01', to: '2026-03-31', course, batch: course }, lateEvening)
  assert.equal(custom.invalid, false)
  assert.equal(custom.days, 90)
  assert.equal(custom.batch, course)
  for (const [from, to] of [['2026-03-31', '2026-01-01'], ['2024-01-01', '2026-01-01'], ['2026-02-30', '2026-03-01'], ['nope', '2026-01-01']]) {
    const bad = analyticsFilters({ range: 'custom', from, to }, lateEvening)
    assert.equal(bad.invalid, true, `${from} to ${to}`)
    assert.equal(bad.days, 30, 'falls back to the last 30 days')
  }
  assert.equal(analyticsFilters({ batch: course }, lateEvening).batch, null)
  assert.equal(analyticsFilters({ course: 'x; drop table' }, lateEvening).course, null)
  assert.equal(analyticsFilters({ tab: 'money' }, lateEvening).tab, 'overview')
  for (const tab of ['overview', 'courses', 'quizzes', 'revenue']) assert.equal(analyticsFilters({ tab }, lateEvening).tab, tab)
})

test('links keep the filters and leave out defaults', () => {
  const filters = analyticsFilters({ range: '90', course, tab: 'revenue', grain: 'week' }, lateEvening)
  assert.equal(analyticsHref(filters), `/dashboard/analytics?range=90&course=${course}&tab=revenue&grain=week`)
  assert.equal(analyticsHref(analyticsFilters({}, lateEvening)), '/dashboard/analytics')
  assert.equal(analyticsHref(filters, { tab: 'overview', grain: 'day' }), `/dashboard/analytics?range=90&course=${course}`)
  assert.equal(analyticsHref(filters, { tab: 'courses', grain: 'day' }), `/dashboard/analytics?range=90&course=${course}&tab=courses`)
  assert.equal(analyticsHref(filters, { table: 'learners' }, '/dashboard/analytics/export'),
    `/dashboard/analytics/export?range=90&course=${course}&tab=revenue&grain=week&table=learners`)
})

test('change against the previous period', () => {
  assert.equal(change(120, 100), 20)
  assert.equal(change(50, 100), -50)
  assert.equal(change(0, 0), 0)
  assert.equal(change(5, 0), null, 'nothing to compare with')
  assert.equal(change(72.5, 70, { points: true }), 2.5)
  assert.equal(change(null, 10), null)
})

function pick({ range, from, to, days }) {
  return { range, from, to, days }
}
