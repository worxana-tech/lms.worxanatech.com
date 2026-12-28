import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

test('guests can discover a case, retry a decision and continue through all three cases', async () => {
  const apps = []
  let courses = []
  const api = createServer((request, response) => {
    const body = request.url.startsWith('/rest/v1/platform_settings') ? { short_name: 'Worxana' } : request.url.startsWith('/rest/v1/courses') ? courses : []
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
  })
  let browser
  try {
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    const app = await startNextFixture({
      SUPABASE_URL: 'http://127.0.0.1:' + api.address().port,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_fixture', WORXANA_DEMO_MODE: '0',
    }, apps)
    const channel = process.env.WORXANA_AUDIT_BROWSER
    browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) })
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } })
    await page.goto(app)
    assert.equal(await page.locator('.brand > span:not(.brand-mark)').isVisible(), true)
    assert.ok((await page.locator('.brand > span:not(.brand-mark)').boundingBox()).width > 30)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.getByRole('link', { name: 'Try a free case' }).click()
    for (const [title, answer] of [['Triage an email outage', 1], ['Route a laptop request', 0], ['Plan a service update', 2]]) {
      await page.getByRole('heading', { name: title }).waitFor()
      const check = page.getByRole('button', { name: 'Check my decision' })
      assert.ok(await check.isDisabled())
      await page.getByRole('radio').nth((answer + 1) % 3).check()
      await check.click()
      await page.getByText('Consider another approach.').waitFor()
      await page.getByRole('radio').nth(answer).check()
      await check.click()
      await page.getByText('Good call.').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (title !== 'Plan a service update') {
        await page.getByRole('link', { name: 'Try the next case' }).click()
      }
    }
    await page.getByRole('link', { name: 'Back to the practice desk' }).click()
    await page.waitForURL(app + '/practice')
    await page.locator('.case-card').first().waitFor()
    assert.equal(await page.locator('.case-card').count(), 3)
    assert.equal((await page.request.get(app + '/practice/unknown')).status(), 404)

    courses = [{ id: 'fixture', title: 'Service operations', summary: 'A published fixture.' }]
    await page.goto(app)
    await page.getByRole('link', { name: 'Browse courses', exact: true }).click()
    await page.waitForURL(app + '/catalogue')
    await page.getByRole('searchbox', { name: 'Search courses' }).fill('no match')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.getByRole('link', { name: 'Service operations', exact: true }).waitFor()
  } finally {
    await browser?.close()
    await stopNextFixtures(apps)
    api.closeAllConnections()
    await new Promise(resolve => api.close(resolve))
  }
})

test('dedicated sign-in links to the demo and the selected role stays readable', async () => {
  const apps = []
  let browser
  try {
    const app = await startNextFixture({ WORXANA_DEMO_MODE: '1', VERCEL_ENV: '', WORXANA_HOSTED: '0' }, apps)
    browser = await chromium.launch({ headless: true, ...(process.env.WORXANA_AUDIT_BROWSER ? { channel: process.env.WORXANA_AUDIT_BROWSER } : {}) })
    const page = await browser.newPage()
    await page.goto(app)
    await page.getByRole('link', { name: 'Sign in', exact: true }).click()
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Try demo accounts' }).click()
    await page.waitForURL(/\/demo\/roles/)
    assert.equal(await page.locator('dialog').isVisible(), false)
    const selected = page.locator('.role-switch a[aria-current="page"]')
    await selected.waitFor()
    const colors = await selected.evaluate(element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundImage }))
    assert.equal(colors.color, 'rgb(255, 255, 255)')
    assert.match(colors.background, /gradient/)
  } finally {
    await browser?.close()
    await stopNextFixtures(apps)
  }
})
