import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'
import { startWaitingProxy } from './helpers/waiting-proxy.mjs'

// Local Supabase only. Each role's menu on a desktop and a phone, the tab rows, "Waiting for you"
// on the Overview and behind the bell, staff search, and what an Admin or a learner must never reach.
const url = 'http://127.0.0.1:54321'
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

const desktop = { width: 1280, height: 609 }
const phone = { width: 375, height: 812 }
const all = { payments: 3, cancellations: 2, answers: 4, results: 6, certificates: 1, drive: 5 }
const none = { payments: 0, cancellations: 0, answers: 0, results: 0, certificates: 0, drive: 0 }
const moneyWords = /payment|cancellation|drive|coupon|order|revenue/i

test('menus, tab rows, waiting work and search for every role', { timeout: 240000 }, async t => {
  assert.ok(process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE && process.env.SUPABASE_PUBLISHABLE_KEY,
    'Use only a loopback Supabase stack with local fixture keys.')
  const db = createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const proxy = await startWaitingProxy(url)
  const apps = []
  let order, browser
  t.after(async () => {
    await browser?.close()
    await stopNextFixtures(apps)
    proxy.close()
    if (order) {
      await check(db.from('course_enrolments').delete().eq('source_order_id', order))
      await check(db.from('course_access_history').delete().eq('source_order_id', order))
      await check(db.from('bank_payment_events').delete().eq('order_id', order))
      await check(db.from('course_orders').delete().eq('id', order))
    }
  })
  const app = await startNextFixture({ SUPABASE_URL: proxy.url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
  browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  const context = await browser.newContext({ viewport: desktop })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const nav = name => page.getByRole('navigation', { name, exact: true })
  const names = async scope => (await scope.getByRole('link').allTextContents()).map(text => text.trim())
  const open = async (path, size = desktop) => {
    await page.setViewportSize(size)
    await page.goto(app + path)
    await page.locator('main h1, main h2').filter({ visible: true }).first().waitFor()
  }
  const fits = async name => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' has no sideways scroll')
  const menuItems = async () => {
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    const menu = page.locator('.identity-menu .navigation-popover')
    await menu.waitFor()
    const items = (await menu.locator('[role=menuitem], [role=menuitemcheckbox]').allTextContents()).map(text => text.trim())
    await page.keyboard.press('Escape')
    return items
  }

  await t.test('visitor', async () => {
    await open('/catalogue')
    assert.deepEqual(await names(nav('Main navigation')), ['Home', 'Courses', 'Practice'])
    assert.deepEqual(await names(nav('Courses pages')), ['All courses', 'Learning paths'])
    await nav('Courses pages').getByRole('link', { name: 'Learning paths' }).click()
    await page.waitForURL(app + '/learning-paths')
    assert.equal(await nav('Courses pages').getByRole('link', { name: 'Learning paths' }).getAttribute('aria-current'), 'page')
    await open('/learning-paths', phone)
    assert.deepEqual(await names(nav('Tab bar')), ['Home', 'Courses', 'Practice', 'Sign in'])
    await fits('visitor phone')
    assert.equal((await page.request.get(app + '/api/staff-waiting')).status(), 401)
  })

  await t.test('learner', async () => {
    await session(context, app, 'learner@worxana.test', db)
    for (const path of ['/dashboard', '/dashboard/learning', '/dashboard/practice', '/dashboard/progress', '/dashboard/certificates', '/dashboard/orders', '/dashboard/profile']) {
      await open(path)
      assert.equal(await page.locator('.workspace-sidebar').count(), 0, path + ' has no side menu')
      assert.deepEqual(await names(nav('Main navigation')), ['Home', 'My courses', 'Practice', 'Progress'])
      await fits(path)
      await page.setViewportSize(phone)
      await fits(path + ' on a phone')
    }
    assert.deepEqual(await names(nav('Tab bar')), ['Home', 'My courses', 'Practice', 'Progress'])
    await open('/dashboard/progress')
    const gap = await page.locator('.analytics-metrics').filter({ visible: true }).evaluate(row =>
      Math.abs(row.getBoundingClientRect().right - row.lastElementChild.getBoundingClientRect().right))
    assert.ok(gap <= 2, 'the progress cards fill the row at 1280 px, gap ' + gap)
    await open('/dashboard')
    assert.deepEqual(await menuItems(), ['Certificates', 'My orders', 'Profile', 'Dark mode', 'Sign out'])
    assert.equal(await page.getByRole('button', { name: /^Waiting work/ }).count(), 0)
    assert.equal((await page.request.get(app + '/dashboard/search?search=a')).status(), 404)
    assert.equal((await page.request.get(app + '/api/staff-waiting')).status(), 403)
  })

  await t.test('Admin', async () => {
    proxy.counts = all
    await session(context, app, 'admin@worxana.test', db)
    await open('/dashboard')
    assert.deepEqual(await names(nav('Staff navigation')), ['Overview', 'Courses', 'Learners', 'Analytics'])
    assert.equal(await nav('Main navigation').count(), 0, 'staff have one menu inside the workspace')
    assert.deepEqual((await page.locator('main .waiting-list .waiting-name').filter({ visible: true }).allTextContents()), ['Written answers to mark', 'Quiz results to release', 'Certificate requests'])
    assert.doesNotMatch(await page.locator('main').innerText(), /payment|cancellation|drive access/i)
    assert.deepEqual(await menuItems(), ['Profile', 'Dark mode', 'View public site', 'Sign out'])
    const waiting = await page.request.get(app + '/api/staff-waiting')
    assert.equal(waiting.headers()['cache-control'], 'private, no-store')
    assert.doesNotMatch(await waiting.text(), moneyWords)
    for (const path of ['/dashboard/access', '/dashboard/access?view=log', '/dashboard/orders', '/dashboard/commerce', '/dashboard/drive-sharing', '/dashboard/settings'])
      assert.equal((await page.request.get(app + path)).status(), 404, 'Admin cannot open ' + path)
    await open('/dashboard/search?search=worxana')
    assert.equal(await page.getByRole('region', { name: 'Payments' }).count(), 0)
    assert.doesNotMatch(await page.locator('main').innerText(), moneyWords)
    await page.setViewportSize(phone)
    assert.deepEqual(await names(nav('Tab bar')), ['Overview', 'Courses', 'Learners', 'Analytics'])
    await fits('Admin phone')
  })

  await t.test('Super Admin menu and tabs', async () => {
    await session(context, app, 'super@worxana.test', db)
    await open('/dashboard')
    const side = nav('Staff navigation')
    assert.deepEqual(await names(side), ['Overview', 'Courses', 'Learners', 'Analytics', 'Payments', 'Settings'])
    for (const link of await side.getByRole('link').all()) {
      const box = await link.boundingBox()
      assert.ok(box.height >= 44 && box.y + box.height <= desktop.height, 'every side link is a full target and visible without scrolling')
    }
    for (const [link, tabs] of [['Courses', ['Courses', 'Learning paths', 'Practice']], ['Learners', ['Learners', 'Marking', 'Certificate requests']],
      ['Payments', ['Payments', 'Coupons']], ['Settings', ['Platform', 'Accounts', 'Audit log', 'Drive access']]]) {
      await side.getByRole('link', { name: link, exact: true }).click()
      const row = nav(link + ' pages')
      await row.waitFor()
      assert.deepEqual(await names(row), tabs)
      for (const tab of tabs) {
        await row.getByRole('link', { name: tab, exact: true }).click()
        await row.locator('[aria-current=page]', { hasText: tab }).waitFor()
        assert.equal(await row.locator('[aria-current]').count(), 1)
        assert.deepEqual((await side.locator('[aria-current]').allTextContents()).map(text => text.trim()), [link], tab + ' keeps ' + link + ' marked')
        await page.setViewportSize(phone)
        await fits(tab + ' on a phone')
        await page.setViewportSize(desktop)
      }
    }
    await page.setViewportSize(phone)
    await page.goto(app + '/dashboard')
    const bar = nav('Tab bar')
    assert.deepEqual(await names(bar), ['Overview', 'Courses', 'Learners', 'Payments'])
    await bar.getByRole('button', { name: 'More' }).click()
    assert.deepEqual(await names(page.getByRole('dialog', { name: 'More' })), ['Analytics', 'Settings'])
    await page.keyboard.press('Escape')
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await fits('header at ' + width)
      const boxes = await page.locator('.header-bar .brand, .header-search-link:visible, .header-bar button:visible').evaluateAll(all => all
        .map(element => element.getBoundingClientRect()).filter(box => box.width).map(box => [box.left, box.right]).sort((a, b) => a[0] - b[0]))
      assert.ok(boxes.length >= 4)
      boxes.forEach(([left], i) => i && assert.ok(left >= boxes[i - 1][1], 'header controls do not touch at ' + width))
    }
  })

  await t.test('waiting work: six, none and one failed', async () => {
    await open('/dashboard')
    const list = page.locator('main .waiting-list').filter({ visible: true })
    assert.deepEqual(await list.locator('li').evaluateAll(rows => rows.map(row => [row.children[1].textContent, row.children[0].textContent])),
      [['Payments to approve', '3'], ['Cancellation requests', '2'], ['Written answers to mark', '4'], ['Quiz results to release', '6'], ['Certificate requests', '1'], ['Drive access to remove', '5']])
    await page.getByRole('button', { name: 'Waiting work, 21 items', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Waiting for you' })
    assert.equal(await sheet.locator('li').count(), 6)
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })

    proxy.counts = none
    await open('/dashboard')
    await page.locator('main').getByText('Nothing is waiting for you.').filter({ visible: true }).waitFor()
    await page.getByRole('button', { name: 'Waiting work', exact: true }).waitFor()
    assert.equal(await page.locator('.bell-count').count(), 0)

    proxy.counts = { ...none, payments: 2, answers: 'fail' }
    await open('/dashboard')
    await page.locator('main').getByText('Could not load: Written answers to mark.').filter({ visible: true }).waitFor()
    assert.equal(await list.locator('li').count(), 1)
    assert.equal(await page.locator('main').getByText('Nothing is waiting for you.').count(), 0)

    proxy.counts = { payments: 'fail', cancellations: 'fail', answers: 'fail', results: 'fail', certificates: 'fail', drive: 'fail' }
    const loaded = page.waitForResponse('**/api/staff-waiting')
    await open('/dashboard/courses')
    await loaded
    const answered = page.waitForResponse('**/api/staff-waiting')
    await page.getByRole('button', { name: 'Waiting work', exact: true }).click()
    await answered
    await sheet.getByText('Waiting work could not be loaded.').waitFor()
    proxy.counts = all
    await sheet.getByRole('button', { name: 'Try again' }).click()
    await sheet.locator('li').nth(5).waitFor()
    await page.keyboard.press('Escape')
  })

  await t.test('approving a payment lowers the count without a reload', async () => {
    proxy.counts = null
    const { users } = await check(db.auth.admin.listUsers({ perPage: 1000 }))
    const idOf = email => users.find(user => user.email === email).id
    const learner = idOf('seed-7@seed.test')
    const taken = (await check(db.from('course_enrolments').select('course_id').eq('learner_id', learner))).map(row => row.course_id)
    const course = (await check(db.from('courses').select('id,title').eq('status', 'published'))).find(row => !taken.includes(row.id))
    order = (await check(db.from('course_orders').insert({ course_id: course.id, learner_id: learner, amount_paise: 100000, received_paise: 100000,
      status: 'paid', paid_at: new Date().toISOString(), item_title: course.title, subtotal_paise: 100000 }).select('id').single())).id
    await check(db.from('bank_payment_events').insert({ order_id: order, kind: 'payment', amount_paise: 100000,
      reference: 'MENUTEST-' + Date.now(), reason: 'Menu test payment', recorded_by: idOf('super@worxana.test'), occurred_on: new Date(Date.now() + 19800000).toISOString().slice(0, 10) }))
    await open('/dashboard')
    await page.evaluate(() => { window.sameDocument = true })
    const row = page.locator('main .waiting-list li').filter({ hasText: 'Payments to approve', visible: true })
    await row.waitFor()
    const before = Number(await row.locator('.waiting-count').textContent())
    let presses = 0
    const press = async target => { presses++; await target.click() }
    await press(row.getByRole('link'))
    await page.getByRole('heading', { name: 'Payments and approvals' }).waitFor()
    await press(page.locator(`main a[href^="/dashboard/orders/${order}"]`).filter({ visible: true }).first())
    await page.getByRole('button', { name: /^Approve (course|lesson) access$/ }).waitFor()
    assert.equal(presses, 2, 'a waiting payment is two presses from the Overview')
    await page.getByRole('button', { name: /^Approve (course|lesson) access$/ }).click()
    await page.waitForURL(/status=saved/)
    assert.equal((await check(db.from('course_orders').select('status').eq('id', order).single())).status, 'approved')
    await nav('Staff navigation').getByRole('link', { name: 'Overview' }).click()
    await page.waitForURL(app + '/dashboard')
    await page.locator('main #waiting-title').waitFor()
    const after = await row.count() ? Number(await row.locator('.waiting-count').textContent()) : 0
    assert.equal(after, before - 1)
    assert.equal(await page.evaluate(() => window.sameDocument), true, 'the page was not reloaded')
    // The Back button must not bring the old number back.
    await page.goBack()
    await page.goBack()
    await page.goBack()
    await page.goBack()
    await page.waitForURL(app + '/dashboard')
    await page.waitForFunction(count => {
      const found = [...document.querySelectorAll('main .waiting-list li')].find(row => row.textContent.includes('Payments to approve'))
      return document.querySelector('main #waiting-title') && Number(found?.querySelector('.waiting-count').textContent ?? 0) === count
    }, after)
  })

  await t.test('search and the dark mode switch by keyboard', async () => {
    await open('/dashboard')
    const field = page.getByRole('search').filter({ visible: true }).getByRole('searchbox')
    await field.fill('100%_worxana')
    await field.press('Enter')
    await page.waitForURL(/\/dashboard\/search\?search=100%25_worxana/)
    await page.getByText('Nothing matches “100%_worxana”.').waitFor()
    await open('/dashboard/search?search=' + encodeURIComponent('%%'))
    assert.equal(await page.locator('.search-group li').count(), 0, 'a percent sign is text, not "match everything"')
    await open('/dashboard/search?search=worxana.test')
    await page.getByRole('region', { name: 'Learners' }).waitFor()
    await open('/dashboard/search?search=a')
    await page.getByText('Type at least 2 characters to search.').waitFor()

    await page.getByRole('button', { name: 'Account menu', exact: true }).focus()
    await page.keyboard.press('Enter')
    const dark = page.getByRole('menuitemcheckbox', { name: 'Dark mode' })
    await dark.waitFor()
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Profile', 'the first item has focus')
    const was = await dark.getAttribute('aria-checked')
    await page.keyboard.press('ArrowDown')
    assert.equal(await dark.evaluate(element => element === document.activeElement), true)
    await page.keyboard.press('Space')
    await page.waitForFunction(was => document.querySelector('[role=menuitemcheckbox]').getAttribute('aria-checked') !== was, was)
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), was === 'true' ? 'light' : 'dark')
  })
})
