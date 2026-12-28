import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

const record = number => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const course = record(9)
const finishedLesson = record(10)
const lesson = record(11)
const order = record(12)
const lessonPath = '/courses/' + course + '/lessons/' + lesson
const courseTitle = 'ServiceNow foundations for service operations'
const lessonTitle = 'Prioritise an incident'
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const accounts = ['learner', 'pending', 'admin', 'super_admin', 'new'].map((name, index) => {
  const user = { id: record(index + 1), email: name + '@example.invalid', aud: 'authenticated',
    user_metadata: { full_name: ['Ananya Rao', 'Arjun Rao', 'Maya Patel', 'Kiran Shah', 'Jamie Rao'][index] } }
  const expiry = Math.floor(Date.now() / 1000) + 3600
  const access_token = [encode({ alg: 'HS256', typ: 'JWT' }), encode({ email: user.email, user_metadata: user.user_metadata, sub: user.id, exp: expiry }), 'Zml4dHVyZQ'].join('.')
  return { role: ['pending', 'new'].includes(name) ? 'learner' : name,
    session: { user, access_token, expires_at: expiry, refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600 } }
})
const [learner, pending, admin, owner, newLearner] = accounts
const outline = [{ id: finishedLesson, title: 'Meet the service desk' }, { id: lesson, title: lessonTitle }]
const placed = new Date(Date.now() - 24 * 3600000).toISOString()
const paid = { id: order, learner_id: pending.session.user.id, course_id: course, course_title: courseTitle,
  item_title: courseTitle, amount_paise: 499900, received_paise: 499900, refunded_paise: 0, status: 'paid', placed_at: placed, paid_at: placed, courses: { title: courseTitle } }

function fixtureApi() {
  let settings = {}
  let managedLesson = { id: lesson, title: lessonTitle, position: 1, published: true, meet_url: 'https://meet.google.com/abc-defg-hij',
    session_starts_at: placed, session_ends_at: new Date(Date.parse(placed) + 3600000).toISOString(),
    body: 'Record impact and urgency before you route the ticket.' }
  const coupons = [{ id: record(30), code: 'PILOT15', discount_kind: 'percent', discount_value: 1500, scope: 'all',
    valid_from: placed, valid_to: new Date(Date.now() + 24 * 3600000).toISOString(), total_limit: 25, learner_limit: 1, enabled: true }]
  const paths = [{ id: record(31), title: 'Service desk pathway', course_ids: [course], published: true }]
  return createServer(async (request, response) => {
    async function payload() {
      let body = ''
      for await (const chunk of request) body += chunk
      return JSON.parse(body)
    }
    function send(data, status = 200, headers = {}) {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(data))
    }
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1')
    const account = accounts.find(value => request.headers.authorization === 'Bearer ' + value.session.access_token)
    if (pathname === '/auth/v1/token' && searchParams.get('grant_type') === 'password') {
      let body = ''
      for await (const chunk of request) body += chunk
      const { email, password } = JSON.parse(body)
      const match = accounts.find(value => value.session.user.email === email)
      return match && password === 'fixture-password' ? send(match.session)
        : send({ error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
    }
    if (pathname === '/auth/v1/signup') return send(newLearner.session)
    if (pathname === '/auth/v1/recover') return send({})
    if (pathname === '/auth/v1/logout') return response.writeHead(204).end()
    if (pathname === '/rest/v1/courses') {
      if (request.method === 'PATCH') {
        settings = { ...settings, ...await payload() }
        return send({ id: course, title: courseTitle, status: 'published', ...settings })
      }
      const rows = account && (account !== admin || searchParams.has('id')) ? [{ id: course, title: courseTitle, status: 'published',
        notify_class: false, notify_lesson: false, notify_access: false, notify_results: true, notify_certificate: true, ...settings }] : []
      if (request.method === 'HEAD') {
        const count = searchParams.get('status') === 'eq.draft' ? 0 : rows.length
        return send([], 200, { 'Content-Range': count ? '0-0/1' : '*/0' })
      }
      return send(request.headers.accept?.includes('vnd.pgrst.object') ? rows[0] : rows)
    }
    if (pathname === '/rest/v1/platform_settings') return send({ short_name: 'Worxana' })
    if (!account) return send(null, 401)
    switch (pathname) {
      case '/auth/v1/user': return send(account.session.user)
      case '/rest/v1/profiles': return send({ role: account.role, deactivated_at: null, terms_required: false })
      case '/rest/v1/rpc/refresh_my_notifications': return send(null)
      case '/rest/v1/rpc/course_setup_checklist': return send([
        { area: 'Schedule', label: 'Language', done: true, applies: true },
        { area: 'Certificate', label: 'Quizzes', done: true, applies: true },
        { area: 'Notifications', label: 'Results notice', done: true, applies: true },
      ])
      case '/rest/v1/learner_notifications': return send(account === learner && searchParams.get('learner_id') === 'eq.' + learner.session.user.id ? [
        { id: record(13), kind: 'assessment', entity_id: course, message: 'Your assessment is ready.', created_at: placed },
        { id: record(14), kind: 'coupon', entity_id: order, message: 'You have a reward coupon.', created_at: placed },
        { id: record(15), kind: 'class', entity_id: lesson, message: 'Class reminder', created_at: placed },
        { id: record(16), kind: 'lesson', entity_id: lesson, message: 'New lesson open', created_at: placed },
        { id: record(17), kind: 'access', entity_id: course, message: 'Access ending soon', created_at: placed },
      ] : [])
      case '/rest/v1/rpc/learner_course_overview': return send(account === learner ? [{
        course_id: course, title: courseTitle, total_lessons: 2, completed_lessons: 1,
        continue_lesson: finishedLesson, granted_at: placed, quiz_pending: false,
      }] : [])
      case '/rest/v1/rpc/learner_lesson_outline': return send(outline)
      case '/rest/v1/lesson_progress': return send(searchParams.has('lesson_id') ? null : [{ lesson_id: finishedLesson, completed_at: placed }])
      case '/rest/v1/lessons': {
        if (searchParams.get('select') === 'id,course_id') return send([{ id: lesson, course_id: course }])
        if (request.method === 'PATCH') {
          managedLesson = { ...managedLesson, ...await payload() }
          return send({ id: lesson })
        }
        if (searchParams.get('is_special') === 'eq.true') return send([])
        return send(searchParams.has('id') ? managedLesson : [managedLesson])
      }
      case '/rest/v1/checkout_coupons': return send(searchParams.has('id')
        ? coupons.find(item => 'eq.' + item.id === searchParams.get('id')) ?? null : coupons)
      case '/rest/v1/rpc/save_checkout_coupon': {
        const { coupon, configuration } = await payload()
        const item = coupons.find(row => row.id === coupon)
        if (item) Object.assign(item, configuration)
        else coupons.push({ id: record(32), ...configuration })
        return send(null)
      }
      case '/rest/v1/learning_paths': {
        if (request.method === 'POST') {
          const item = { id: record(33), ...await payload() }
          paths.push(item)
          return send({ id: item.id })
        }
        if (request.method === 'PATCH') {
          const item = paths.find(row => 'eq.' + row.id === searchParams.get('id'))
          Object.assign(item, await payload())
          return send({ id: item.id })
        }
        return send(searchParams.has('id') ? paths.find(item => 'eq.' + item.id === searchParams.get('id')) ?? null : paths)
      }
      case '/rest/v1/rpc/has_course_access': return send(account === learner)
      case '/rest/v1/rpc/record_lesson_progress':
      case '/rest/v1/course_attendance':
      case '/rest/v1/rpc/read_lesson_recording': return send(null)
      case '/rest/v1/course_orders':
        // One payment is waiting; nobody has asked to cancel.
        if (request.method === 'HEAD') return send([], 200, { 'Content-Range': searchParams.has('cancellation_requested_at') ? '*/0' : '0-0/1' })
        return send(account === pending ? [paid] : [])
      case '/rest/v1/rpc/staff_grading_queue':
      case '/rest/v1/certificate_requests':
      case '/rest/v1/rpc/drive_sharing_to_remove': return send([], 200, request.method === 'HEAD' ? { 'Content-Range': '*/0' } : {})
      case '/rest/v1/rpc/staff_learning_summary': return send({ active_learners: account === owner ? 12 : 0, certificates: 0, upcoming_sessions: 0 })
      case '/rest/v1/checkout_settings': return send({ payment_window_hours: 72 })
      case '/rest/v1/rpc/finance_checkout_summary': return send({ gross: 499900, refunds: 0, successful: 1, pending: 0, failed: 0, cancelled: 0, courses: [], days: [] })
      case '/rest/v1/rpc/finance_checkout_orders': return send([paid])
      default: return send([])
    }
  })
}

const evidence = process.env.WORXANA_UI_EVIDENCE
async function screenshot(page, name) {
  if (evidence) await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' })
}

async function assertFits(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
}
async function login(page, account) {
  await page.getByLabel('Email address').fill(account.session.user.email)
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

test('Home, account forms and workspace navigation work across roles and display sizes', { timeout: 100_000 }, async () => {
  const apps = []
  const api = fixtureApi()
  let browser
  try {
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    const app = await startNextFixture({
      SUPABASE_URL: 'http://127.0.0.1:' + api.address().port, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_fixture',
      AUTH_CAPTCHA: 'off', AUTH_GOOGLE: 'on', AUTH_RESET_EMAIL: 'on', APP_URL: 'http://127.0.0.1:8988', WORXANA_DEMO_MODE: '0',
    }, apps)
    const channel = process.env.WORXANA_AUDIT_BROWSER
    browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) })
    const phone = await browser.newPage({ viewport: { width: 375, height: 844 }, reducedMotion: 'reduce' })
    phone.setDefaultTimeout(8000)
    await phone.goto(app)
    await phone.locator('.training-hero').getByRole('heading', { name: /Build skills for/ }).waitFor()
    // The logo mark is an SVG glyph painted with its own gradient.
    assert.equal(await phone.locator('header .brand-mark linearGradient').count() > 0, true)
    await screenshot(phone, 'after-home-mobile')
    // Phones navigate with the floating tab bar; the current page is marked.
    const tabBar = phone.getByRole('navigation', { name: 'Tab bar' })
    assert.equal(await tabBar.getByRole('link', { name: 'Home', exact: true }).getAttribute('aria-current'), 'page')
    await assertFits(phone)
    await phone.goto(app + lessonPath)
    await phone.waitForURL(/\/account\?next=/)
    const next = new URL(phone.url()).searchParams.get('next')
    assert.equal(next, lessonPath)
    const checkEmptyForm = async count => {
      const form = phone.locator('form.centre-auth-form')
      assert.equal(await form.evaluate(el => el.noValidate), true)
      await form.locator('button[type="submit"]').click()
      await form.locator('.setup-errors:focus').waitFor()
      assert.equal(await form.locator('[aria-invalid=true]').count(), count)
      assert.equal(await form.locator('.setup-errors a').count(), count)
      await form.locator('.setup-errors a').first().click()
      await form.locator('input:focus').waitFor()
    }
    await screenshot(phone, 'after-sign-in-mobile')
    await checkEmptyForm(2)
    await phone.getByRole('link', { name: 'Create account', exact: true }).click()
    await phone.getByRole('heading', { name: 'Create account', exact: true }).waitFor()
    await screenshot(phone, 'after-register-mobile')
    await checkEmptyForm(4)
    assert.equal(new URL(phone.url()).searchParams.get('next'), lessonPath)
    await phone.locator('main').getByRole('link', { name: 'Sign in', exact: true }).click()
    await phone.getByRole('link', { name: 'Forgot password?' }).click()
    await phone.getByRole('heading', { name: 'Reset your password' }).waitFor()
    await screenshot(phone, 'after-forgot-mobile')
    await checkEmptyForm(1)
    await phone.getByLabel('Email address').fill(learner.session.user.email)
    await phone.getByRole('button', { name: 'Send reset link' }).click()
    await phone.getByText(/a reset link will arrive shortly/).waitFor()
    await phone.getByRole('link', { name: 'Back to sign in' }).click()
    await phone.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
    await phone.getByLabel('Email address').fill(learner.session.user.email)
    await phone.getByLabel('Password', { exact: true }).fill('incorrect-fixture')
    await phone.getByRole('button', { name: 'Show password' }).click()
    assert.equal(await phone.locator('#account-password').getAttribute('type'), 'text')
    await phone.getByRole('button', { name: 'Sign in', exact: true }).click()
    await phone.getByRole('alert').filter({ hasText: 'Sign-in failed' }).waitFor()
    assert.equal(await phone.getByLabel('Email address').inputValue(), learner.session.user.email)
    await login(phone, learner)
    await phone.waitForURL(app + lessonPath)
    await phone.getByRole('heading', { name: lessonTitle, exact: true }).waitFor()
    await phone.locator('main').getByRole('link', { name: 'My courses', exact: true }).click()
    await phone.waitForURL(app + '/dashboard/learning')
    await phone.getByRole('heading', { name: 'My courses' }).waitFor()
    await phone.goto(app + '/dashboard')
    await phone.getByRole('heading', { name: lessonTitle, exact: true }).waitFor()
    await assertFits(phone)
    await screenshot(phone, 'after-learner-mobile')
    const bell = phone.getByRole('button', { name: 'Notifications', exact: true })
    assert.equal(await bell.getAttribute('aria-label'), 'Notifications')
    assert.equal(await phone.request.get(app + '/api/notifications').then(response => response.headers()['cache-control']), 'private, no-store')
    let feedRequests = 0
    await phone.route('**/api/notifications', route => {
      feedRequests++
      return feedRequests === 1 ? route.fulfill({ status: 503 }) : route.continue()
    })
    await phone.setViewportSize({ width: 320, height: 844 })
    await bell.click()
    const sheet = phone.getByRole('dialog', { name: 'Notifications' })
    await sheet.getByText('Notifications could not be loaded.').waitFor()
    await sheet.getByRole('button', { name: 'Try again' }).click()
    const assessment = sheet.getByRole('link', { name: /Your assessment is ready/ })
    await assessment.waitFor()
    assert.equal(await assessment.getAttribute('href'), '/courses/' + course + '/quiz')
    assert.equal(await sheet.getByText('You have a reward coupon.').evaluate(node => node.closest('a')), null)
    for (const message of ['Class reminder', 'New lesson open']) {
      assert.equal(await sheet.getByText(message).evaluate(node => node.closest('a').getAttribute('href')), lessonPath)
    }
    assert.equal(await sheet.getByText('Access ending soon').evaluate(node => node.closest('a').getAttribute('href')), '/courses/' + course)
    const notifications = await phone.locator('.notification-sheet').boundingBox()
    assert.ok(notifications && notifications.x >= 0 && notifications.x + notifications.width <= 320)
    await assessment.focus()
    await phone.keyboard.press('Escape')
    assert.equal(await bell.evaluate(el => el === document.activeElement), true)
    await assertFits(phone)
    await phone.unroute('**/api/notifications')
    await phone.getByRole('button', { name: 'Continue lesson' }).click()
    await phone.waitForURL(app + lessonPath)
    const accountMenu = phone.getByRole('button', { name: 'Account menu', exact: true })
    await phone.setViewportSize({ width: 320, height: 844 })
    await accountMenu.click()
    const popover = await phone.locator('.identity-menu .navigation-popover').boundingBox()
    assert.ok(popover && popover.x >= 0 && popover.x + popover.width <= 320)
    const signOut = phone.getByRole('menuitem', { name: 'Sign out', exact: true })
    await signOut.focus()
    await phone.keyboard.press('Escape')
    assert.equal(await accountMenu.evaluate(el => el === document.activeElement), true)
    await accountMenu.click()
    await signOut.click()
    await phone.getByText('You’ve signed out.').waitFor()
    assert.equal((await phone.request.get(app + '/api/notifications')).status(), 401)
    await phone.getByRole('navigation', { name: 'Tab bar' }).getByRole('link', { name: 'Sign in', exact: true }).waitFor()
    await phone.goBack()
    await phone.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
    await phone.reload()
    await phone.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()

    const desktop = await browser.newPage({ viewport: { width: 1440, height: 950 } })
    desktop.setDefaultTimeout(8000)
    await desktop.goto(app + '/catalogue')
    await desktop.getByRole('link', { name: 'Home', exact: true }).click()
    await desktop.waitForURL(app + '/')
    assert.equal(await desktop.getByRole('link', { name: 'Home', exact: true }).getAttribute('aria-current'), 'page')
    await screenshot(desktop, 'after-home-desktop')
    await desktop.goto(app + '/account')
    await screenshot(desktop, 'after-sign-in-desktop')
    await desktop.getByRole('link', { name: 'Forgot password?' }).click()
    await desktop.getByRole('heading', { name: 'Reset your password' }).waitFor()
    await screenshot(desktop, 'after-forgot-desktop')
    await desktop.goto(app + '/account?mode=signup')
    await screenshot(desktop, 'after-register-desktop')
    await desktop.getByLabel('Full name').fill('Jamie Rao')
    await desktop.getByLabel('Email address').fill(newLearner.session.user.email)
    await desktop.getByLabel('Password', { exact: true }).fill('fixture-password')
    await desktop.getByRole('checkbox', { name: /I agree to/ }).check()
    await desktop.getByRole('button', { name: 'Create account', exact: true }).click()
    await desktop.waitForURL(app + '/dashboard')
    await desktop.getByRole('heading', { name: 'Find your first course' }).waitFor()
    await desktop.getByRole('button', { name: 'Notifications', exact: true }).click()
    await desktop.getByText('You’re all caught up.', { exact: true }).waitFor()
    await desktop.context().clearCookies()
    await desktop.goto(app + '/account')
    await login(desktop, pending)
    await desktop.getByRole('link', { name: 'View order status' }).waitFor()
    assert.equal(await desktop.getByRole('link', { name: 'View order status' }).getAttribute('href'), '/dashboard/orders/' + order)
    paid.received_paise = 100000
    await desktop.reload()
    await desktop.getByText('Partially paid', { exact: true }).first().waitFor()
    await desktop.getByText(/partial payment has been recorded/).first().waitFor()
    paid.received_paise = 599900
    await desktop.reload()
    await desktop.getByText('Reconciliation required', { exact: true }).first().waitFor()
    await desktop.getByText(/needs to reconcile an excess payment/).first().waitFor()
    paid.received_paise = paid.amount_paise
    await desktop.reload()
    await desktop.getByText('Paid · awaiting approval', { exact: true }).first().waitFor()
    await desktop.getByText(/Access follows approval/).first().waitFor()
    await desktop.context().clearCookies()
    await desktop.goto(app + '/account')
    await login(desktop, learner)
    await desktop.waitForURL(app + '/dashboard')
    await screenshot(desktop, 'after-learner-desktop')
    await desktop.context().clearCookies()
    await desktop.goto(app + '/account')
    await login(desktop, owner)
    const approvals = desktop.getByRole('listitem').filter({ hasText: 'Payments to approve' }).getByRole('link', { name: 'Review payments' })
    await approvals.waitFor()
    await screenshot(desktop, 'after-super-admin-desktop')
    await desktop.setViewportSize({ width: 375, height: 844 })
    await assertFits(desktop)
    await screenshot(desktop, 'after-super-admin-mobile')
    await desktop.setViewportSize({ width: 1440, height: 950 })
    await approvals.click()
    await desktop.waitForURL(app + '/dashboard/orders?status=paid')
    await desktop.getByRole('heading', { name: 'Payments and approvals' }).waitFor()
    await desktop.setViewportSize({ width: 320, height: 800 })
    await desktop.getByText('More filters', { exact: true }).click()
    const from = desktop.getByLabel('Activity date from (IST)', { exact: true }).and(desktop.locator('input'))
    await from.fill('2026-11-03')
    const openCalendar = desktop.getByRole('button', { name: 'Open calendar for Activity date from (IST)', exact: true })
    await openCalendar.click()
    const calendar = desktop.getByRole('dialog', { name: 'Activity date from (IST)' })
    const day = calendar.locator('[data-day="2026-11-03"]')
    assert.equal(await day.evaluate(node => node === document.activeElement), true)
    await desktop.keyboard.press('ArrowRight')
    assert.equal(await calendar.locator('[data-day="2026-11-04"]').evaluate(node => node === document.activeElement), true)
    await desktop.keyboard.press('Enter')
    assert.equal(await calendar.locator('[data-day="2026-11-04"]').getAttribute('aria-pressed'), 'true')
    await screenshot(desktop, 'calendar-mobile')
    await calendar.getByRole('button', { name: 'Use date', exact: true }).click()
    assert.equal(await from.inputValue(), '2026-11-04')
    await openCalendar.click()
    await desktop.keyboard.press('Escape')
    assert.equal(await openCalendar.evaluate(node => node === document.activeElement), true)
    await assertFits(desktop)
    await desktop.getByRole('button', { name: 'Apply filters' }).click()
    await desktop.waitForURL(url => url.searchParams.get('from') === '2026-11-04')
    await desktop.getByRole('heading', { name: 'Payments and approvals' }).waitFor()
    await desktop.goto(app + '/dashboard/commerce')
    await desktop.getByRole('link', { name: 'PILOT15', exact: true }).waitFor()
    assert.equal(await desktop.getByLabel('Valid until (IST)').count(), 0)
    assert.equal(await desktop.getByLabel('Hours to pay').count(), 0)
    await assertFits(desktop)
    await screenshot(desktop, 'coupons-mobile')
    await desktop.getByRole('link', { name: 'Create coupon', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Create coupon', exact: true }).waitFor()
    await desktop.getByRole('button', { name: 'Open calendar for Valid until (IST)', exact: true }).click()
    const dateTime = desktop.getByRole('dialog', { name: 'Valid until (IST)' })
    await dateTime.getByLabel('Hour (24-hour)').selectOption('17')
    await dateTime.getByLabel('Minute', { exact: true }).selectOption('30')
    await dateTime.getByRole('button', { name: 'Use date and time' }).click()
    assert.match(await desktop.getByLabel('Valid until (IST)', { exact: true }).and(desktop.locator('input')).inputValue(), /^\d{4}-\d{2}-\d{2}T17:30$/)

    // Text typed before React takes over the streamed form is reset, so wait until the field is live.
    await desktop.waitForFunction(() => [...document.querySelectorAll('input[name="code"]')]
      .some(input => input.checkVisibility() && Object.keys(input).some(key => key.startsWith('__reactProps'))))
    await desktop.getByLabel('Code', { exact: true }).fill('WEEKEND20')
    await desktop.getByLabel('Discount value', { exact: true }).fill('20')
    await desktop.getByLabel('Valid until (IST)', { exact: true }).and(desktop.locator('input')).fill(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 16))
    await desktop.getByLabel('Reason', { exact: true }).fill('Local release test')
    await desktop.getByRole('button', { name: 'Create coupon', exact: true }).click()
    await desktop.waitForURL(url => url.pathname === '/dashboard/commerce' && url.searchParams.get('status') === 'saved')
    await desktop.getByRole('link', { name: 'WEEKEND20', exact: true }).waitFor()
    await desktop.getByRole('link', { name: 'WEEKEND20', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Edit WEEKEND20', exact: true }).waitFor()
    assert.equal(await desktop.getByLabel('Discount value', { exact: true }).inputValue(), '20')
    await desktop.goto(app + '/dashboard/commerce?view=settings')
    await desktop.getByLabel('Hours to pay').filter({ visible: true }).waitFor()

    const editor = app + '/dashboard/courses/' + course
    await desktop.setViewportSize({ width: 1280, height: 609 })
    await desktop.goto(editor + '?view=schedule')
    await desktop.locator('.quiz-save-bar:visible').waitFor()
    assert.ok(await desktop.locator('.workspace-sidebar').evaluate(el => el.clientHeight > 0 && el.scrollHeight <= el.clientHeight))
    assert.ok(await desktop.locator('.quiz-save-bar:visible').evaluate(bar => {
      bar.parentElement.scrollIntoView({ block: 'end', behavior: 'instant' })
      const top = bar.getBoundingClientRect().top
      const body = bar.previousElementSibling
      return getComputedStyle(bar).position === 'sticky' && top < innerHeight && body.getBoundingClientRect().bottom <= top &&
        [...body.querySelectorAll('input,select,textarea')].every(el => el.getBoundingClientRect().bottom <= top)
    }))
    await desktop.getByRole('button', { name: 'Next', exact: true }).click()
    await desktop.locator('.setup-errors').waitFor()
    assert.doesNotMatch(await desktop.locator('main').innerText(), /saved/i)
    await desktop.setViewportSize({ width: 375, height: 844 })
    await desktop.goto(editor)
    await desktop.getByRole('heading', { name: 'Lessons and materials', exact: true }).waitFor()
    assert.equal(await desktop.getByLabel('Course title', { exact: true }).count(), 0)
    assert.equal(await desktop.getByLabel('Lesson title', { exact: true }).count(), 0)
    await assertFits(desktop)
    await screenshot(desktop, 'course-editor-mobile')
    await desktop.getByRole('link', { name: 'Add lesson', exact: true }).click()
    await desktop.getByLabel('Lesson title', { exact: true }).waitFor()
    assert.equal(await desktop.getByLabel('Order', { exact: true }).inputValue(), '2')
    await desktop.getByRole('link', { name: 'All lessons', exact: true }).click()
    await desktop.getByRole('link', { name: lessonTitle, exact: true }).click()
    await desktop.getByLabel('Lesson title', { exact: true }).fill('Prioritise a major incident')
    await desktop.getByRole('button', { name: 'Save lesson', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Prioritise a major incident', exact: true }).waitFor()
    assert.equal(new URL(desktop.url()).searchParams.get('lesson'), lesson)
    const sections = desktop.getByRole('navigation', { name: 'Course editor sections' })
    await sections.getByRole('link', { name: 'Course settings', exact: true }).click()
    await desktop.getByLabel('Course title', { exact: true }).waitFor()
    await desktop.getByRole('button', { name: 'Save course', exact: true }).click()
    await desktop.getByText('Changes saved.', { exact: true }).waitFor()
    assert.equal(new URL(desktop.url()).searchParams.get('view'), 'settings')
    const previousViewport = desktop.viewportSize()
    await desktop.setViewportSize({ width: 1440, height: 950 })
    await desktop.locator('.course-checklist summary').click()
    const headings = await desktop.locator('.checklist-areas h3').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top))
    assert.equal(headings.length, 3)
    assert.ok(Math.max(...headings) - Math.min(...headings) < 1)
    await desktop.locator('.course-checklist summary').click()
    await sections.getByRole('link', { name: 'Notifications', exact: true }).click()
    const ruleForm = desktop.locator('.notifications-settings')
    await ruleForm.getByRole('heading', { name: /Notifications/ }).waitFor()
    const optionHeights = () => ruleForm.locator('.setup-field').first().locator('.rule-option > span')
      .evaluateAll(nodes => nodes.map(node => node.offsetHeight))
    const before = await optionHeights()
    assert.equal(before.length, 2)
    assert.equal(before[0], before[1])
    const minutes = ruleForm.locator('input[name="reminder_minutes"]')
    assert.equal(await minutes.isVisible(), false)
    await ruleForm.locator('input[name="notify_class"][value="yes"] + span').click()
    await minutes.fill('30')
    assert.deepEqual(await optionHeights(), before)
    await ruleForm.getByRole('button', { name: 'Next', exact: true }).click()
    await desktop.getByRole('heading', { name: /Step 9 of 10/ }).waitFor()
    await desktop.locator('.wizard-bar').getByRole('button', { name: 'Back', exact: true }).click()
    assert.equal(await minutes.inputValue(), '30')
    await desktop.setViewportSize({ width: 375, height: 844 })
    await desktop.reload()
    await desktop.waitForFunction(() => {
      const nav = document.querySelector('.course-editor-tabs')
      const tab = nav?.querySelector('[aria-current="page"]')?.getBoundingClientRect()
      const box = nav?.getBoundingClientRect()
      return nav?.scrollWidth > nav?.clientWidth && nav.scrollLeft > 0 && tab.left >= box.left && tab.right <= box.right
    })
    // Once the strip has scrolled, a back arrow brings the earlier tabs back into view.
    const back = desktop.getByRole('button', { name: 'Show earlier course tabs', exact: true })
    await back.waitFor({ state: 'visible' })
    await screenshot(desktop, 'course-editor-tabs-phone')
    const startLeft = await desktop.locator('.course-editor-tabs').filter({ visible: true }).evaluate(nav => nav.scrollLeft)
    await back.click()
    await desktop.waitForFunction(start => document.querySelector('.course-editor-tabs').scrollLeft < start, startLeft)
    const lines = await sections.getByRole('link').evaluateAll(links => links.map(link => link.offsetTop))
    assert.ok(lines.length >= 8)
    assert.equal(new Set(lines).size, 1)
    await assertFits(desktop)
    await desktop.setViewportSize(previousViewport)
    await sections.getByRole('link', { name: 'Attendance', exact: true }).click()
    await desktop.getByRole('link', { name: 'Prioritise a major incident', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Attendance register', exact: true }).waitFor()
    await desktop.getByRole('link', { name: 'Back to attendance', exact: true }).click()
    await sections.getByRole('link', { name: 'Assessment', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Manage assessment', exact: true }).waitFor()
    await desktop.locator('.course-checklist summary').click()
    await desktop.locator('.course-checklist').getByRole('link', { name: /Results notice/ }).waitFor()
    await sections.getByRole('link', { name: 'Pricing and access', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Grant course access', exact: true }).waitFor()

    await desktop.setViewportSize({ width: 1440, height: 950 })
    await desktop.goto(editor)
    await screenshot(desktop, 'course-editor-desktop')
    await desktop.goto(app + '/dashboard/paths')
    assert.equal(await desktop.getByLabel('Path name').count(), 0)
    await desktop.getByRole('link', { name: 'Service desk pathway', exact: true }).waitFor()
    await screenshot(desktop, 'learning-paths-desktop')
    await desktop.getByRole('link', { name: 'Create learning path', exact: true }).click()
    await desktop.getByLabel('Path name').fill('Practical service management')
    await desktop.locator('input[name="course-' + course + '"]').fill('1')
    await desktop.getByRole('button', { name: 'Create path', exact: true }).click()
    await desktop.getByRole('link', { name: 'Practical service management', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Edit Practical service management', exact: true }).waitFor()
    assert.equal(await desktop.locator('input[name="course-' + course + '"]').inputValue(), '1')
    await desktop.setViewportSize({ width: 320, height: 844 })
    await assertFits(desktop)
    await screenshot(desktop, 'learning-path-editor-mobile')


    await desktop.setViewportSize({ width: 768, height: 1024 })
    await assertFits(desktop)

    await desktop.setViewportSize({ width: 1440, height: 950 })
    await desktop.context().clearCookies()
    await desktop.goto(app + '/account')
    await login(desktop, admin)
    await desktop.getByRole('link', { name: 'Create your first course' }).waitFor()
    await screenshot(desktop, 'after-admin-desktop')
    assert.equal(await desktop.getByRole('link', { name: 'Payments and approvals' }).count(), 0)
    assert.equal((await desktop.request.get(app + '/dashboard/orders')).status(), 404)
    assert.equal((await desktop.request.get(editor + '?view=access')).status(), 404)
    assert.equal((await desktop.request.get(app + '/dashboard/commerce?view=create')).status(), 404)
    assert.equal((await desktop.request.get(app + '/api/notifications')).status(), 403)
    await desktop.setViewportSize({ width: 375, height: 844 })
    await assertFits(desktop)
    await screenshot(desktop, 'after-admin-mobile')
    await desktop.getByRole('navigation', { name: 'Tab bar' }).getByRole('link', { name: 'Courses', exact: true }).click()
    await desktop.getByRole('heading', { name: 'Manage courses' }).waitFor()
    assert.equal(await desktop.getByLabel('Course title', { exact: true }).count(), 0)
    await desktop.getByRole('link', { name: 'Create your first course' }).click()
    await desktop.getByLabel('Course title', { exact: true }).waitFor()
    await assertFits(desktop)
  } finally {
    await browser?.close()
    await stopNextFixtures(apps)
    api.closeAllConnections()
    await new Promise(resolve => api.close(resolve))
  }
})
