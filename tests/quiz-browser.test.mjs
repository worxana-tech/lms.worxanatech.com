import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

const course = '00000000-0000-4000-8000-000000000060'
const sitting = '00000000-0000-4000-8000-000000000061'
const question = '00000000-0000-4000-8000-000000000062'
const user = { id: '00000000-0000-4000-8000-000000000063', email: 'quiz-audit@example.invalid', aud: 'authenticated' }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')

test('Audit D: a quiz clock 503 locks the controls through hydration and preserves the original expiry', { timeout: 45000 }, async () => {
  const apps = []
  const expiry = Date.now() + 60000
  const expiresAt = new Date(expiry).toISOString()
  const expires_at = Math.floor(Date.now() / 1000) + 3600
  const access_token = [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: user.id, exp: expires_at }), 'Zml4dHVyZQ'].join('.')
  const cookie = 'base64-' + encode({ user, access_token, expires_at, refresh_token: 'fixture' })
  let submissions = []
  const api = createServer(async (request, response) => {
    const reply = (value, status = 200) => {
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    }
    if (request.headers.authorization !== 'Bearer ' + access_token) return reply(null, 401)
    switch (new URL(request.url, 'http://127.0.0.1').pathname) {
      case '/auth/v1/user': return reply(user)
      case '/rest/v1/profiles': return reply({ role: 'learner', deactivated_at: null, terms_required: false })
      case '/rest/v1/rpc/read_course_quiz': return reply({
        title: 'Timed audit fixture', pass_percent: 80, attempts_used: submissions.length, attempt_limit: 2,
        time_limit_minutes: 1, sitting_id: submissions.length ? null : sitting, expires_at: expiresAt,
        questions: [{ id: question, prompt: 'Choose one', choices: ['First answer', 'Second answer'] }],
      })
      case '/rest/v1/quiz_attempts': return reply([])
      case '/rest/v1/rpc/submit_course_quiz': {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        submissions.push(JSON.parse(Buffer.concat(chunks).toString()))
        return reply(sitting)
      }
      default: return reply(null, 404)
    }
  })
  let browser
  try {
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    const app = await startNextFixture({
      SUPABASE_URL: 'http://127.0.0.1:' + api.address().port,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_fixture',
      AUTH_GOOGLE: 'off', AUTH_CAPTCHA: 'off', APP_URL: '', WORXANA_HOSTED: '0', NETLIFY: 'false', VERCEL_ENV: '',
    }, apps)
    const channel = process.env.WORXANA_AUDIT_BROWSER
    browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) })
    const observed = {}

    for (const phase of ['beforeExpiry', 'afterExpiry']) {
      submissions = []
      const page = await browser.newPage()
      page.setDefaultTimeout(8000)
      await page.context().addCookies([{ name: 'sb-127-auth-token', value: cookie, url: app }])
      await page.addInitScript(() => {
        const wallTime = Date.now
        Date.now = () => wallTime() + 8 * 3600000
        const elapsed = performance.now.bind(performance)
        let advance = 0
        Object.defineProperty(performance, 'now', { value: () => elapsed() + advance })
        window.advanceQuizFixtureClock = amount => { advance += amount }
      })
      let online = false
      const serverTime = phase === 'beforeExpiry' ? expiry - 12000 : expiry + 1000
      await page.route('**/api/quiz-clock', route => online
        ? route.fulfill({ json: { now: serverTime } })
        : route.fulfill({ status: 503, json: { message: 'Audit clock unavailable' } }))
      let enableScripts
      const scriptsReady = new Promise(resolve => { enableScripts = resolve })
      await page.route(/\/_next\/static\/.*\.js(?:$|\?)/, async route => {
        await scriptsReady
        await route.continue()
      })
      const controls = async () => ({
        answersDisabled: await page.getByLabel('Second answer').isDisabled(),
        submitDisabled: await page.getByRole('button', { name: 'Submit answers' }).isDisabled(),
      })
      try {
        await page.goto(app + '/courses/' + course + '/quiz', { waitUntil: 'commit' })
        await page.getByRole('timer').getByText('Checking time remaining…').waitFor()
        const beforeHydration = await controls()
        const outage = page.waitForResponse(response => response.url().endsWith('/api/quiz-clock') && response.status() === 503)
        enableScripts()
        await outage
        await page.getByText(/The timer is reconnecting/).waitFor()
        const afterFailure = await controls()

        online = true
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
        let remainingFitsOriginalDeadline = null
        let enabledBeforeExpiry = null
        if (phase === 'beforeExpiry') {
          const remaining = page.getByRole('timer').getByText(/Time remaining \d+:\d+/)
          await remaining.waitFor()
          const time = (await remaining.textContent()).match(/(\d+):(\d+)$/)
          const seconds = Number(time[1]) * 60 + Number(time[2])
          remainingFitsOriginalDeadline = seconds > 0 && seconds <= 12
          enabledBeforeExpiry = await page.getByLabel('Second answer').isEnabled()
            && await page.getByRole('button', { name: 'Submit answers' }).isEnabled()
          await page.getByLabel('Second answer').check()

          // Expire the known deadline while a later clock request is also unavailable.
          online = false
          await page.evaluate(() => {
            window.advanceQuizFixtureClock(13000)
            window.dispatchEvent(new Event('pageshow'))
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('pageshow'))
          })
        } else {
          // Both activation signals can arrive while the clock is recovering.
          await page.evaluate(() => {
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('pageshow'))
          })
        }
        await page.getByText('Quiz scored. Your latest result is below.').waitFor({ timeout: 12000 })
        observed[phase] = { beforeHydration, afterFailure, remainingFitsOriginalDeadline, enabledBeforeExpiry, submissions }
      } finally {
        enableScripts()
        await page.close()
      }
    }
    const locked = { answersDisabled: true, submitDisabled: true }
    assert.deepEqual(observed, {
      beforeExpiry: {
        beforeHydration: locked, afterFailure: locked, remainingFitsOriginalDeadline: true, enabledBeforeExpiry: true,
        submissions: [{ course, submission: sitting, answers: { [question]: ['2'] } }],
      },
      afterExpiry: {
        beforeHydration: locked, afterFailure: locked, remainingFitsOriginalDeadline: null, enabledBeforeExpiry: null,
        submissions: [{ course, submission: sitting, answers: {} }],
      },
    })
  } finally {
    await browser?.close()
    await stopNextFixtures(apps)
    api.closeAllConnections()
    await new Promise(resolve => api.close(resolve))
  }
})
