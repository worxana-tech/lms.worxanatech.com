import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

// Local Supabase only. Staff analytics, the Super Admin revenue tab, CSV exports, keyboard values on charts,
// phone layout, and the learner's own progress page. With the local analytics seed loaded
// (scripts/seed-analytics.sh) it also checks every analytics page answers within 800 ms.
const url = 'http://127.0.0.1:54321'
const output = 'output/stage2/analytics'
const check = async query => {
  const { error, data } = await query
  if (error) throw Error('Local fixture query failed: ' + error.code + ' ' + error.message)
  return data
}

async function session(context, app, email, db) {
  await context.clearCookies()
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await check(db.auth.admin.generateLink({ email, type: 'magiclink' }))
  const { session } = await check(client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' }))
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  const chunks = value.match(/.{1,3000}/g)
  await context.addCookies(chunks.map((value, i) => ({
    url: app, name: 'sb-127-auth-token' + (chunks.length > 1 ? '.' + i : ''), value, httpOnly: true,
  })))
}

async function snap(page, name) {
  for (const width of [1280, 375])
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: width === 1280 ? 609 : 812 })
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; window.scrollTo(0, 0) }, theme)
      await page.waitForTimeout(200)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} overflows at ${width}px`)
      if (!process.env.ANALYTICS_SCREENSHOTS) continue
      await mkdir(output, { recursive: true })
      await page.screenshot({ path: `${output}/${name}-${width}-${theme}.png`, animations: 'disabled', fullPage: width === 375 })
    }
  await page.setViewportSize({ width: 1280, height: 609 })
}

const visible = (page, selector) => page.locator(selector).filter({ visible: true }).first()

test('analytics: staff views, revenue for the Super Admin only, CSV, keyboard values, phone cards and My progress', { timeout: 300000 }, async t => {
  assert.ok(process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE && process.env.SUPABASE_PUBLISHABLE_KEY,
    'Use only a loopback Supabase stack with local fixture keys.')
  const db = createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const seeded = await check(db.from('courses').select('id').eq('title', 'Seed analytics course 1').maybeSingle())
  const apps = []
  const app = await startNextFixture({ SUPABASE_URL: url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
  const browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  let page
  t.after(async () => {
    if (!t.passed && page && !page.isClosed()) {
      await mkdir(output, { recursive: true })
      await page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {})
    }
    await browser.close()
    await stopNextFixtures(apps)
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 609 } })
  page = await context.newPage()

  // Admin: learning analytics, no revenue.
  await session(context, app, 'admin@worxana.test', db)
  await page.goto(app + '/dashboard/analytics?range=90')
  await visible(page, '.analytics-metrics').waitFor()
  assert.ok(await page.getByRole('link', { name: 'Analytics' }).first().isVisible(), 'staff sidebar links to Analytics')
  assert.equal(await page.locator('.analytics-metrics:visible > div').count(), 7)
  assert.equal(await page.getByRole('link', { name: 'Revenue' }).count(), 0, 'Admins never see the Revenue tab')
  for (const [tab, headings] of [
    ['quizzes', ['Quizzes', 'Hardest questions', 'Practice by set', 'Practice by topic']],
    ['courses', ['Course progress', 'Lesson drop-off', 'Attendance', 'Learners']],
    ['overview', ['Enrolments over time', 'Active learners per week', 'Learners who need attention']],
  ]) {
    await page.goto(app + '/dashboard/analytics?range=90&tab=' + tab)
    await visible(page, `h2:text-is("${headings[0]}")`).waitFor()
    for (const heading of headings) assert.ok(await visible(page, `h2:text-is("${heading}")`).isVisible(), heading + ' is shown')
  }
  await snap(page, 'staff-overview')
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.chart-box')].every(box => box.scrollWidth <= box.clientWidth + 1)),
    'charts fit their panels on a desktop screen')

  // A chart value shows on keyboard focus, not only on hover.
  const point = visible(page, '.chart-point')
  if (await point.count()) {
    // Tab from the element just before the first chart point, as a keyboard user would.
    await point.evaluate(element => {
      const before = document.createElement('button')
      before.id = 'tab-start'
      element.closest('.chart-box').before(before)
      before.focus()
    })
    await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('chart-point')), 'Tab reaches a chart value')
    await page.waitForFunction(() => getComputedStyle(document.activeElement.querySelector('.chart-tip')).opacity === '1', null, { timeout: 5000 })
    await page.evaluate(() => document.getElementById('tab-start')?.remove())
  }

  // Filters live in the URL.
  const course = seeded?.id ?? (await check(db.from('courses').select('id').eq('status', 'published').limit(1).single())).id
  await page.selectOption('.analytics-filters select[name="course"]', course)
  await page.getByRole('button', { name: 'Show' }).click()
  await page.waitForURL(/course=/)
  assert.match(page.url(), new RegExp('course=' + course))
  await page.getByRole('navigation', { name: 'Analytics views' }).getByRole('link', { name: 'Courses' }).click()
  await visible(page, '#dropoff-title').waitFor()
  assert.match(page.url(), new RegExp('course=' + course), 'the filters stay when the tab changes')

  // Every table exports CSV; revenue exports are Super Admin only.
  const csv = await page.request.get(app + '/dashboard/analytics/export?table=learners&range=90&course=' + course)
  assert.equal(csv.status(), 200)
  assert.match(csv.headers()['content-type'], /text\/csv/)
  assert.match(await csv.text(), /^learner_id,learner_name,email,course_id/)
  assert.equal((await page.request.get(app + '/dashboard/analytics/export?table=revenue-courses&range=90')).status(), 404)
  await page.goto(app + '/dashboard/analytics?tab=revenue')
  await visible(page, 'h1').waitFor()
  assert.equal(await visible(page, 'h1').textContent(), 'This page isn’t here.')
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  assert.match(await page.title(), /^Page not found/, 'the not-found page keeps the not-found tab title after loading')

  // Phone: tables become cards and charts fit without scrolling sideways.
  await page.goto(app + '/dashboard/analytics?range=90&tab=courses&course=' + course)
  await visible(page, '#learners-title').waitFor()
  await page.setViewportSize({ width: 375, height: 812 })
  const row = visible(page, '.analytics-table tbody tr')
  if (await row.count()) assert.equal(await row.evaluate(element => getComputedStyle(element).display), 'grid')
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.chart-box')].every(box => box.scrollWidth <= box.clientWidth + 1)),
    'charts fit their panels on a phone')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow at 375px')
  await page.setViewportSize({ width: 1280, height: 609 })
  await snap(page, 'staff-course')

  // Super Admin: revenue, with the link to the Payments page for the same filters.
  await session(context, app, 'super@worxana.test', db)
  await page.goto(app + '/dashboard/analytics?tab=revenue&range=90')
  await visible(page, '#collected-title').waitFor()
  assert.ok(await visible(page, 'dt:text-is("Collected")').isVisible())
  assert.match(await visible(page, '.analytics-match a').getAttribute('href'), /^\/dashboard\/orders\?from=\d{4}-\d{2}-\d{2}&to=/)
  const revenue = await page.request.get(app + '/dashboard/analytics/export?table=revenue-series&range=90&grain=week')
  assert.equal(revenue.status(), 200)
  assert.match(await revenue.text(), /^bucket,collected_inr,refunded_inr/)
  await snap(page, 'revenue')

  // Learner: own progress only; staff analytics are not there.
  await session(context, app, 'learner@worxana.test', db)
  await page.goto(app + '/dashboard/progress')
  await visible(page, '.analytics-metrics').waitFor()
  assert.equal(await visible(page, 'h1').textContent(), 'My progress')
  assert.ok(await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Progress', exact: true }).isVisible(), 'the learner menu links to Progress')
  for (const heading of ['Lessons completed per week', 'Quiz scores', 'Practice by topic'])
    assert.ok(await visible(page, `h2:text-is("${heading}")`).isVisible(), heading + ' is shown')
  await snap(page, 'my-progress')
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.chart-box')].every(box => box.scrollWidth <= box.clientWidth + 1)),
    'progress charts fit their panels on a desktop screen')
  // Quiz scores on a phone: each date label once, none cut off at the chart's edge, none overlapping.
  await page.setViewportSize({ width: 375, height: 812 })
  const axis = await page.evaluate(() => {
    const svg = [...document.querySelectorAll('svg.chart[aria-label="Quiz scores over time"]')].find(el => el.getClientRects().length)
    if (!svg) return null
    const frame = svg.getBoundingClientRect()
    const labels = [...svg.querySelectorAll('.chart-axes > text:not(.chart-axis-name)')].map(text => {
      const box = text.getBoundingClientRect()
      return { text: text.textContent, left: box.left, right: box.right }
    }).sort((a, b) => a.left - b.left)
    return { frame: { left: frame.left, right: frame.right }, labels }
  })
  assert.ok(axis && axis.labels.length > 0, 'the learner has quiz scores to chart')
  for (const [i, label] of axis.labels.entries()) {
    assert.ok(label.left >= axis.frame.left - 0.5 && label.right <= axis.frame.right + 0.5, `"${label.text}" is inside the chart at 375 px`)
    if (i) assert.ok(label.left >= axis.labels[i - 1].right, `"${axis.labels[i - 1].text}" and "${label.text}" do not overlap`)
    if (i) assert.notEqual(label.text, axis.labels[i - 1].text, 'a date is labelled only when it changes')
  }
  await page.setViewportSize({ width: 1280, height: 609 })
  await page.goto(app + '/dashboard/analytics')
  await visible(page, 'h1').waitFor()
  assert.equal(await visible(page, 'h1').textContent(), 'This page isn’t here.')
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  assert.match(await page.title(), /^Page not found/, 'the not-found page keeps the not-found tab title after loading')
  assert.equal((await page.request.get(app + '/dashboard/analytics/export?table=learners')).status(), 404)

  // Server time on the seeded database: the whole streamed page, median of three warm runs.
  if (seeded) {
    const timings = []
    for (const [email, path] of [
      ['admin@worxana.test', '/dashboard/analytics?range=90'],
      ['admin@worxana.test', '/dashboard/analytics?range=90&course=' + seeded.id],
      ['admin@worxana.test', '/dashboard/analytics?range=90&tab=courses'],
      ['admin@worxana.test', '/dashboard/analytics?range=90&tab=quizzes'],
      ['super@worxana.test', '/dashboard/analytics?tab=revenue&range=90'],
      ['seed-7@seed.test', '/dashboard/progress'],
    ]) {
      await session(context, app, email, db)
      await page.request.get(app + path)
      const runs = []
      for (let run = 0; run < 3; run++) {
        const started = performance.now()
        const response = await page.request.get(app + path)
        await response.body()
        runs.push(performance.now() - started)
        assert.equal(response.status(), 200, path)
      }
      timings.push([path, Math.round(runs.sort((a, b) => a - b)[1])])
    }
    console.log('Analytics page times (ms):', JSON.stringify(timings))
    for (const [path, ms] of timings) assert.ok(ms < 800, `${path} took ${ms} ms`)
  }
})
