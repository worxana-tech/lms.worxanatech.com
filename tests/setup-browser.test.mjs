import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

const course = '00000000-0000-4000-8000-000000000080'
const quiz = '00000000-0000-4000-8000-000000000081'
const user = { id: '00000000-0000-4000-8000-000000000082', email: 'editor@example.invalid' }
const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url')
const expires_at = Math.floor(Date.now() / 1000) + 3600
const access_token = [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: user.id, email: user.email, exp: expires_at }), 'Zml4dHVyZQ'].join('.')
const cookie = 'base64-' + encode({ user, access_token, expires_at, refresh_token: 'fixture' })

const samples = {
  course: [
    { title: 'Service desk', category: 'IT', level: 'beginner', summary: 'Support a new service.' },
    { description: 'Learn to prioritise incidents.', outcomes: 'Assign priority.', instructor: 'Trainer' },
    { language: 'English', total_hours: '10', weekly_effort_hours: '2' },
    { lesson_order: 'free', lesson_release: 'all' },
    { join_window_minutes: '0', recording_access: 'access' },
    { enrolment_kind: 'open', access_mode: 'days', default_access_days: '90', after_expiry: 'read' },
    { certificate_enabled: 'no' },
    { notify_class: 'no', notify_lesson: 'yes', notify_access: 'no', notify_results: 'no', notify_certificate: 'yes' },
    { pricing: 'free', reason: 'Free access for the cohort' },
  ],
  quiz: [
    { title: 'Check your progress', kind: 'graded', prerequisite: 'none', show_rules: 'yes' },
    { timed: 'yes', time_limit_minutes: '15', availability: 'always',
      attempt_limit: '2', cooldown_minutes: '0', score_policy: 'highest', retake_after_pass: 'no',
      navigation: 'free', shuffle_questions: 'no', shuffle_choices: 'yes', question_selection: 'all', tab_warning: 'yes' },
    { pass_mode: 'percent', pass_percent: '70', negative_marking: 'no', partial_marks: 'yes',
      result_timing: 'submit', show_score: 'yes', show_pass_fail: 'yes', show_question_results: 'no',
      show_correct_answers: 'no', show_explanations: 'no' },
  ],
}

for (const [kind, answers] of Object.entries(samples)) {
  test(kind + ' setup validates, saves one topic at a time and gates publication', { timeout: 90000 }, async () => {
    const isQuiz = kind === 'quiz'
    const table = isQuiz ? 'course_quizzes' : 'courses'
    const row = isQuiz ? { id: quiz, course_id: course, published: false } : { id: course, status: 'draft' }
    const writes = []
    let questions = []
    let reject = true
    const api = createServer(async (req, res) => {
      const reply = (value, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1')
      const resource = pathname.split('/').at(-1)
      const payload = async () => {
        let data = ''
        for await (const chunk of req) data += chunk
        return JSON.parse(data)
      }
      if (resource === 'user') return reply(user)
      if (resource === 'platform_settings') return reply({ short_name: 'Worxana' })
      if (resource === 'profiles') return reply({ role: 'super_admin', terms_required: false })
      if (resource === 'quiz_questions') return reply(questions)
      if (resource === 'choose_course_price') {
        const args = await payload()
        writes.push(args)
        row.free_enrolment = args.allow_free
        return reply(null)
      }
      if (resource === table && ['PATCH','POST'].includes(req.method)) {
        const change = await payload()
        if (reject) {
          reject = false
          return reply({ code: '22023', message: 'Invalid input' }, 400)
        }
        writes.push(change)
        Object.assign(row, change)
        return reply(row)
      }
      if (resource === 'courses' || resource === 'course_quizzes') {
        const item = resource === table ? row : { id: course, title: 'Service operations', status: 'draft' }
        return reply(req.headers.accept?.includes('vnd.pgrst.object') ? item : searchParams.has('id') ? [item] : [])
      }
      return reply([])
    })
    const apps = []
    let browser
    try {
      api.listen(0, '127.0.0.1')
      await once(api, 'listening')
      const app = await startNextFixture({ SUPABASE_URL: 'http://127.0.0.1:' + api.address().port,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_fixture', APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false' }, apps)
      browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
      const page = await browser.newPage({ viewport: { width: 1280, height: 609 } })
      await page.context().addCookies([{ name: 'sb-127-auth-token', value: cookie, url: app }])
      page.setDefaultTimeout(10000)
      const root = app + '/dashboard/courses'
      const path = root + '/' + course + (isQuiz ? '/quiz/' + quiz : '?view=settings&topic=lesson-rules')
      const form = page.locator('form.wizard:visible').first()
      const button = name => form.getByRole('button', { name, exact: true })
      const wait = async index => {
        await form.getByRole('heading', { name: new RegExp('Step ' + index + ' of') }).waitFor()
        const scrollers = await form.evaluate(wizard => [wizard, ...wizard.querySelectorAll('*')]
          .filter(el => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
          .map(el => el.tagName + '.' + el.className))
        assert.deepEqual(scrollers, [], kind + ' step ' + index + ' must scroll with the page')
      }
      await page.goto(path)
      if (isQuiz) {
        await wait(4)
        assert(await button('Publish').isDisabled())
        assert.match(await form.locator('.publish-reason').innerText(), /Basics, Time and attempts, Scoring and results/)
      } else {
        // One settings topic: nothing chosen, so Save writes nothing and the first missing choice gets the focus.
        await button('Save').click()
        await form.locator('.setup-errors').waitFor()
        assert.equal(await page.evaluate(() => document.activeElement.name), 'lesson_order')
        assert.equal(writes.length, 0)
        await page.goto(root + '/' + course + '?view=setup')
        await wait(1)
        assert(await button('Review and publish').isDisabled())
      }
      await page.goto((isQuiz ? root + '/' + course + '/quiz' : root) + '?view=create')
      await wait(1)
      assert.equal(await form.locator(':checked').count(), 0)
      assert(await button('Review and publish').isDisabled())
      await button('Next').click()
      await form.locator('.setup-errors').waitFor()
      assert((await form.locator('.setup-errors a').count()) >= 2)
      assert(await form.locator('[name=title]').evaluate(el => el === document.activeElement))
      await form.locator('.setup-errors a').first().click()
      assert(await form.locator('[name=title]').evaluate(el => el === document.activeElement))
      assert.equal(writes.length, 0)
      for (const [i, fields] of answers.entries()) {
        await wait(i + 1)
        for (const [name, value] of Object.entries(fields)) {
          const input = form.locator('[name="' + name + '"]').first()
          if (await input.getAttribute('type') === 'radio') await form.locator('[name="' + name + '"][value="' + value + '"] + span').click()
          else await input.fill(value)
        }
        if (!i) {
          await button('Next').click()
          await form.locator('.setup-errors').waitFor()
          await page.waitForFunction(() => document.activeElement?.name === 'title')
          assert.doesNotMatch(await form.innerText(), /saved/i)
          assert.equal(writes.length, 0)
        }
        await button('Next').click()
        await wait(i + 2)
        assert.equal(writes.length, i + 1)
        assert.match(await form.innerText(), /Saved ·/)
        if (!i) {
          const control = isQuiz ? form.locator('[name=timed][value=yes] + span') : form.locator('[name=description]')
          if (isQuiz) await control.click()
          else await control.fill('Unsaved change')
          const warning = page.waitForEvent('dialog').then(async dialog => {
            assert.match(dialog.message(), /unsaved changes/)
            await dialog.dismiss()
          })
          await button('Back').click()
          await warning
          await wait(2)
          page.once('dialog', dialog => dialog.accept())
          await button('Back').click()
          await wait(1)
          assert.equal(await form.locator('[name=title]').inputValue(), fields.title)
          await button('Next').click()
          await wait(2)
          await button('Save and finish later').click()
          await page.waitForURL(isQuiz ? root + '/' + course + '/quiz' : root)
          await page.goto(isQuiz ? path : root + '/' + course + '?view=setup')
          await wait(2)
          assert.equal(writes.length, 1)
        }
      }
      if (isQuiz) {
        assert(await button('Publish').isDisabled())
        assert.match(await form.locator('.publish-reason').innerText(), /Questions/)
        questions = [{ active: true, kind: 'single', correct_choices: [1] }]
        await page.goto(path)
        await wait(4)
      }
      assert(await button('Publish').isEnabled())
      await button('Publish').click()
      await page.waitForURL(/status=published/)
      assert.equal(isQuiz ? row.published : row.status, isQuiz ? true : 'published')
    } finally {
      await browser?.close()
      await stopNextFixtures(apps)
      api.closeAllConnections()
      api.close()
    }
  })
}
