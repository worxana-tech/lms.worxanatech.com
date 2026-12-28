import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'
import { startWaitingProxy } from './helpers/waiting-proxy.mjs'

// Local Supabase only. Every staff screen as the Super Admin and as an Admin, on a desktop and a phone.
const url = 'http://127.0.0.1:54321'
const desktop = { width: 1280, height: 609 }
const phone = { width: 375, height: 812 }
const sizes = [desktop, phone]
const check = async query => {
  const { error, data } = await query
  if (error) throw Error('Local fixture query failed: ' + error.code + ' ' + error.message)
  return data
}
const db = process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE
  ? createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } }) : null

async function signedInPage(browser, app, email) {
  const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce' })
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await check(db.auth.admin.generateLink({ email, type: 'magiclink' }))
  const { session } = await check(client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' }))
  const chunks = ('base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')).match(/.{1,3000}/g)
  await context.addCookies(chunks.map((value, i) => ({
    url: app, name: 'sb-127-auth-token' + (chunks.length > 1 ? '.' + i : ''), value, httpOnly: true,
  })))
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  return page
}

async function start(t) {
  assert.ok(db && process.env.SUPABASE_PUBLISHABLE_KEY, 'Use only a loopback Supabase stack with local fixture keys.')
  const proxy = await startWaitingProxy(url)
  const apps = []
  const undo = []
  let browser
  t.after(async () => {
    await browser?.close()
    await stopNextFixtures(apps)
    proxy.close()
    for (const step of undo.reverse()) await step()
  })
  const app = await startNextFixture({ SUPABASE_URL: proxy.url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
  browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  const [owner, admin] = await Promise.all(['super@worxana.test', 'admin@worxana.test'].map(email => signedInPage(browser, app, email)))
  const open = async (page, path, size) => {
    if (size) await page.setViewportSize(size)
    const response = await page.goto(app + path, { waitUntil: 'load' })
    await page.locator('main').filter({ visible: true }).first().waitFor()
    return response
  }
  return { app, proxy, browser, owner, admin, open, undo }
}

// Nothing wider than the screen, and nothing that only shows by scrolling sideways.
async function noSideways(page, where) {
  await page.locator('main:visible').waitFor()
  assert.deepEqual(await page.evaluate(() => [
    ...(document.documentElement.scrollWidth > innerWidth ? ['page'] : []),
    ...[...document.querySelectorAll('main *')].filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1 &&
      ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)).map(el => el.tagName + '.' + el.className),
  ]), [], where + ' scrolls sideways')
}
const shown = (page, selector) => page.locator(selector).filter({ visible: true })
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).waitFor()
const address = page => { const at = new URL(page.url()); return at.pathname + at.search }

// A course with every choice made, copied from the local seed.
async function makeCourse(undo, changes) {
  const [{ id: _id, ...seed }] = await check(db.from('courses').select('*').eq('title', 'ServiceNow Platform Fundamentals').limit(1))
  const { id } = await check(db.from('courses').insert({ ...seed, certificate_signature_path: null, ...changes }).select('id').single())
  undo.push(() => check(db.from('courses').delete().eq('id', id)))
  return id
}
const readCourse = id => check(db.from('courses').select('*').eq('id', id).single())

test('course editor: five tabs, settings topics, setup steps and old addresses', { timeout: 180000 }, async t => {
  const { owner, admin, open, undo } = await start(t)
  const title = 'Staff screens course'
  const live = await makeCourse(undo, { title, status: 'published' })
  const ready = await makeCourse(undo, { title: 'Staff screens ready', status: 'unpublished' })
  const blank = await check(db.from('courses').insert({ title: 'Staff screens unfinished' }).select('id').single()).then(row => row.id)
  undo.push(() => check(db.from('courses').delete().eq('id', blank)))
  const editor = '/dashboard/courses/' + live
  const tabs = page => shown(page, '.course-editor-tabs').getByRole('link')

  await t.test('the owner gets five tabs, an admin four, on at most two rows', async () => {
    for (const [page, names] of [[owner, ['Lessons', 'Quizzes', 'Classes', 'Settings', 'Price']], [admin, ['Lessons', 'Quizzes', 'Classes', 'Settings']]]) {
      for (const size of sizes) {
        for (const [i, view] of ['', '/quiz', '?view=classes', '?view=settings', '?view=price'].slice(0, names.length).entries()) {
          await open(page, editor + view, size)
          await tabs(page).first().waitFor()
          assert.deepEqual(await tabs(page).allTextContents(), names)
          assert.equal(await shown(page, '.course-editor-tabs').locator('[aria-current=page]').textContent(), names[i])
          assert.ok(new Set(await tabs(page).evaluateAll(links => links.map(link => link.offsetTop))).size <= 2)
          await noSideways(page, view || 'lessons')
          assert.equal(await shown(page, '.course-checklist').count() + await shown(page, '.step-strip').count(), 0, 'no setup on a finished course')
          await page.waitForFunction(wanted => document.title.startsWith(wanted), names[i] + ' · ' + title)
        }
      }
    }
    assert.equal((await open(admin, editor + '?view=price')).status(), 404)
    assert.doesNotMatch(await admin.title(), /Staff screens/)
    await open(admin, '/dashboard/courses/00000000-0000-4000-8000-000000000000')
    await admin.waitForFunction(() => /not found/i.test(document.title))
  })

  await t.test('every old address opens the right place', async () => {
    const batch = await check(db.from('course_batches').insert({ course_id: live, name: 'January morning', starts_on: '2027-01-04', ends_on: '2027-02-04',
      enrol_opens_at: '2026-12-01T00:00:00Z', enrol_closes_at: '2027-01-10T00:00:00Z', class_days: [1, 3], class_starts: '09:00', class_ends: '10:00' }).select('id').single())
    for (const [old, now, heading] of [
      ['settings', '?view=settings', 'Settings'], ['schedule', '?view=settings&topic=lesson-rules', 'Lesson rules'],
      ['certificate', '?view=settings&topic=certificate', 'Certificate'], ['notifications', '?view=settings&topic=notifications', 'Notifications'],
      ['batches', '?view=classes', null], ['batches&batch=' + batch.id, '?view=classes&batch=' + batch.id, null],
      ['attendance', '?view=classes&part=attendance', null], ['access', '?view=price', 'Price'],
    ]) {
      await open(owner, editor + '?view=' + old)
      await owner.waitForURL(at => at.pathname + at.search === editor + now)
      if (heading) await shown(owner, 'main').getByRole('heading', { name: heading, exact: true }).waitFor()
    }
    await open(owner, editor + '?view=batches&batch=' + batch.id)
    assert.equal(await shown(owner, 'input[name=name]').inputValue(), 'January morning')
    assert.equal((await open(admin, editor + '?view=access')).status(), 404)
    await open(owner, '/dashboard/courses/' + blank + '?view=setup')
    await owner.getByRole('heading', { name: /Step 1 of 10/ }).waitFor()
  })

  await t.test('each topic saves, names itself, and a wrong value saves nothing', async () => {
    for (const [page, size] of [[owner, desktop], [admin, phone]]) {
      for (const [topic, name, field, good, bad, column] of [
        ['about-course', 'About', 'weekly_effort_hours', '6', '99', 'weekly_effort_hours'],
        ['lesson-rules', 'Lesson rules', 'join_window_minutes', '20', '9999', 'join_window_minutes'],
        ['enrolment', 'Enrolment', 'default_access_days', '200', '0', 'default_access_days'],
        ['certificate', 'Certificate', 'certificate_lessons', '70', '101', 'certificate_lessons'],
      ]) {
        const before = await readCourse(live)
        await open(page, editor + '?view=settings', size)
        await shown(page, '.settings-topics').getByRole('link', { name: 'Edit ' + name, exact: true }).click()
        const form = shown(page, 'form.topic-form')
        await form.waitFor()
        assert.equal(await form.getByRole('button', { name: 'Save', exact: true }).count(), 1)
        await noSideways(page, topic)
        if (topic === 'about-course') await form.locator('[name=title]').fill(title + ' edited')
        await form.locator(`[name=${field}]`).fill(bad)
        await form.getByRole('button', { name: 'Save', exact: true }).click()
        await form.locator('.setup-errors').waitFor()
        assert.equal(await page.evaluate(() => document.activeElement.name), field)
        assert.deepEqual(await readCourse(live), before, topic + ' saved part of a wrong form')
        const covered = await page.evaluate(() => {
          const field = document.activeElement.getBoundingClientRect(), bar = [...document.querySelectorAll('.quiz-save-bar')].find(el => el.getClientRects().length)
          return getComputedStyle(bar).position === 'sticky' && field.bottom > bar.getBoundingClientRect().top
        })
        assert.equal(covered, false)
        if (topic === 'about-course') await form.locator('[name=title]').fill(title)
        const value = String(Number(good) + sizes.indexOf(size))
        await form.locator(`[name=${field}]`).fill(value)
        await form.getByRole('button', { name: 'Save', exact: true }).click()
        await page.waitForURL(at => at.searchParams.get('status') === 'saved-' + topic && !at.searchParams.has('topic'))
        assert.match(await shown(page, '.notice').first().innerText(), new RegExp('^' + name))
        assert.equal(String((await readCourse(live))[column]), value)
      }
      await open(page, editor + '?view=settings&topic=notifications', size)
      const form = shown(page, 'form.topic-form')
      await form.locator('[name=notify_class][value=yes] + span').click()
      await form.locator('[name=reminder_minutes]').fill('2')
      await form.getByRole('button', { name: 'Save', exact: true }).click()
      await form.locator('.setup-errors').waitFor()
      assert.equal((await readCourse(live)).reminder_minutes, size === desktop ? null : 30)
      await form.locator('[name=reminder_minutes]').fill('30')
      await form.getByRole('button', { name: 'Save', exact: true }).click()
      await says(page, 'Notifications saved.')
      assert.equal((await readCourse(live)).reminder_minutes, 30)
    }
  })

  await t.test('leaving a topic with typed changes asks first; Cancel changes nothing', async () => {
    const before = await readCourse(live)
    await open(owner, editor + '?view=settings&topic=about-course', desktop)
    await shown(owner, '[name=summary]').fill('Not saved')
    const cancel = shown(owner, 'form.topic-form').getByRole('link', { name: 'Cancel', exact: true })
    owner.once('dialog', dialog => dialog.dismiss())
    await cancel.click()
    assert.match(address(owner), /topic=about-course/)
    owner.once('dialog', dialog => dialog.accept())
    await cancel.click()
    await shown(owner, '.settings-topics').waitFor()
    assert.deepEqual(await readCourse(live), before)
  })

  await t.test('status and copying sit under More, and status never publishes', async () => {
    await open(admin, editor + '?view=settings', phone)
    const more = shown(admin, 'details.settings-copy')
    assert.equal(await more.getByRole('button', { name: 'Unpublish' }).isVisible(), false)
    await more.locator('> summary').press('Enter')
    await more.getByRole('heading', { name: /Copy settings/ }).waitFor()
    await more.getByRole('button', { name: 'Unpublish', exact: true }).evaluate(button => { button.value = 'published' })
    await more.getByRole('button', { name: 'Archive', exact: true }).click()
    await says(admin, 'Course status changed.')
    assert.equal((await readCourse(live)).status, 'archived')
    if (!await more.evaluate(el => el.open)) await more.locator('> summary').click()
    const draft = more.getByRole('button', { name: 'Move back to draft', exact: true })
    await draft.evaluate(button => { button.value = 'published' })
    await draft.click()
    await admin.waitForURL(/status=invalid-status/)
    assert.equal((await readCourse(live)).status, 'archived')
    await check(db.from('courses').update({ status: 'published' }).eq('id', live))
  })

  await t.test('Price belongs to the Super Admin, in the address and in what is sent', async () => {
    await open(owner, editor + '?view=price', desktop)
    const form = shown(owner, 'form.topic-form')
    await form.locator('[name=pricing][value=paid] + span').click()
    await form.locator('[name=price]').fill('4999')
    await form.locator('[name=tax]').fill('18')
    await form.locator('[name=returning][value=normal] + span').click()
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    await form.locator('.setup-errors').waitFor()
    assert.equal((await readCourse(live)).price_paise, null)
    await form.locator('[name=reason]').fill('Local release test')
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    await says(owner, 'Price saved.')
    assert.equal((await readCourse(live)).price_paise, 499900)
    await owner.getByRole('heading', { name: 'Grant course access', exact: true }).waitFor()

    // The same save, sent by an Admin who changes the topic in the request.
    await open(admin, editor + '?view=settings&topic=lesson-rules', desktop)
    let answer
    await admin.route('**' + editor + '**', async route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const body = request.postDataBuffer().toString('latin1')
      assert.match(body, /lesson-rules/)
      const response = await route.fetch({ postData: Buffer.from(body.replace(/lesson-rules/g, 'price'), 'latin1') })
      answer = await response.text()
      await route.fulfill({ response, body: answer })
    })
    await shown(admin, 'form.topic-form').getByRole('button', { name: 'Save', exact: true }).click()
    await shown(admin, '.setup-errors').waitFor()
    assert.match(answer, /unavailable for your role/)
    assert.equal((await readCourse(live)).price_paise, 499900)
    await admin.unroute('**' + editor + '**')
  })

  await t.test('setup steps show only while setting up', async () => {
    for (const size of sizes) {
      await open(owner, '/dashboard/courses/' + blank, size)
      await shown(owner, '.course-checklist').waitFor()
      await noSideways(owner, 'unfinished course')
      await shown(owner, '.editor-title').getByRole('link', { name: 'Continue setup' }).click()
      await owner.getByRole('heading', { name: /Step 1 of 10/ }).waitFor()
      await noSideways(owner, 'setup steps')
      const step = shown(owner, '.step-strip').getByRole('button')
      if (size === phone) {
        assert.equal(await step.count(), 0)
        await owner.getByRole('button', { name: 'All steps', exact: true }).click()
      }
      assert.equal(await step.count(), 10)
      await noSideways(owner, 'setup step list')

      const done = '/dashboard/courses/' + ready
      await open(owner, done, size)
      assert.equal(await shown(owner, '.course-checklist').count(), 0)
      await shown(owner, '.editor-title').getByRole('link', { name: 'Review and publish', exact: true }).click()
      await shown(owner, 'form.wizard').getByRole('heading', { name: 'Review and publish', exact: true }).waitFor()
      assert.equal(await shown(owner, '.step-strip').count(), 0)
      assert.ok(await owner.getByRole('button', { name: 'Publish', exact: true }).isEnabled())
      await owner.getByRole('button', { name: 'Edit Lessons', exact: true }).click()
      await owner.waitForURL(/topic=lesson-rules/)
    }
    await open(owner, '/dashboard/courses/' + ready + '?view=setup')
    await owner.getByRole('button', { name: 'Publish', exact: true }).click()
    await says(owner, 'Course published.')
    assert.equal((await readCourse(ready)).status, 'published')
    await open(owner, '/dashboard/courses/' + ready + '?view=setup')
    await owner.waitForURL(/view=settings/)
  })
})

test('quiz builder: four steps, a half-finished quiz, More and results on a phone', { timeout: 120000 }, async t => {
  const { owner, admin, open, undo } = await start(t)
  const course = await makeCourse(undo, { title: 'Staff quiz course', status: 'draft' })
  const [{ id: source, first_published_at: _first, ...seed }] = await check(db.from('course_quizzes').select('*').eq('kind', 'graded').eq('published', true).not('course_id', 'is', null).limit(1))
  const addQuiz = async changes => (await check(db.from('course_quizzes').insert({ ...seed, course_id: course, lesson_id: null, published: false, is_final: false, ...changes }).select('id').single())).id
  undo.push(async () => {
    const quizzes = await check(db.from('course_quizzes').update({ published: false }).eq('course_id', course).select('id'))
    await check(db.from('quiz_questions').delete().in('quiz_id', quizzes.map(quiz => quiz.id)))
    await check(db.from('course_quizzes').delete().eq('course_id', course))
  })
  const readQuiz = id => check(db.from('course_quizzes').select('*').eq('id', id).maybeSingle())
  const base = '/dashboard/courses/' + course + '/quiz/'
  const wizard = page => shown(page, 'form.wizard')

  await t.test('a half-finished quiz opens at the first step with something missing', async () => {
    const half = await addQuiz({ title: 'Half quiz', attempt_limit: null, result_timing: null })
    for (const size of sizes) {
      await open(owner, base + half, size)
      await wizard(owner).getByRole('heading', { name: /Step 4 of 4/ }).waitFor()
      assert.deepEqual(await shown(owner, '.step-strip').getByRole('button').evaluateAll(all => all.map(el => el.textContent.replace('✓ ', ''))),
        ['Basics', 'Time and attempts', 'Scoring and results', 'Review and publish'])
      assert.deepEqual(await wizard(owner).locator('.publish-reason button').allTextContents(), ['Time and attempts', 'Scoring and results'])
      await wizard(owner).locator('.publish-reason button').last().click()
      await wizard(owner).getByRole('heading', { name: /Step 3 of 4/ }).waitFor()
      await noSideways(owner, 'quiz step 3')
      // The old builder left its own marker in the browser, whatever step it was on.
      await owner.evaluate(key => localStorage.setItem(key, 'cooldown'), 'setup-resume-' + half)
      await open(owner, base + half, size)
      await wizard(owner).getByRole('heading', { name: /Step 2 of 4/ }).waitFor()
      assert.equal(await shown(owner, '.setup-errors').count(), 0)
      await owner.waitForFunction(() => document.title.startsWith('Half quiz · Staff quiz course'))
    }
  })

  await t.test('rules that depend on another step still hold, and the bar never covers the field to fix', async () => {
    const id = await addQuiz({ title: 'Cross rules', availability: 'always', opens_at: null, closes_at: null })
    for (const size of sizes) {
      await open(admin, base + id, size)
      const form = wizard(admin)
      await form.getByRole('button', { name: 'Edit Scoring and results' }).click()
      const before = await readQuiz(id)
      await form.locator('[name=result_timing][value=close] + span').click()
      await form.getByRole('button', { name: 'Next', exact: true }).click()
      await form.locator('.setup-errors').getByText('Set a closing time in Time and attempts or choose another release option.').waitFor()
      assert.deepEqual(await readQuiz(id), before)
      const [field, bar] = await admin.evaluate(() => [document.activeElement.closest('.setup-field').querySelector('input:focus').getBoundingClientRect().bottom,
        [...document.querySelectorAll('.quiz-save-bar')].find(el => el.getClientRects().length).getBoundingClientRect().top])
      assert.ok(field <= bar, 'the bar covers the field')
      admin.once('dialog', dialog => dialog.accept())
      await form.getByRole('button', { name: 'Basics' }).click()
      await form.getByRole('heading', { name: /Step 1 of 4/ }).waitFor()
      assert.equal(await form.locator('[name=prerequisite][value=module]').count(), 0, 'no modules, so no module rule')
    }
  })

  await t.test('More holds the final assessment and deleting, with the same rules', async () => {
    const id = await addQuiz({ title: 'More quiz' })
    await open(owner, base + id, phone)
    const more = shown(owner, '.quiz-more')
    assert.equal(await more.getAttribute('open'), null)
    await more.locator('summary').click()
    await more.getByRole('button', { name: 'Make it the final assessment' }).click()
    await shown(owner, '.editor-title').getByText('Final assessment', { exact: true }).waitFor()
    assert.equal((await readQuiz(id)).is_final, true)
    await more.locator('summary').click()
    await more.getByLabel('Quiz title').fill('Wrong name')
    await more.getByRole('button', { name: 'Delete quiz' }).click()
    await says(owner, 'Type the quiz title exactly to delete it.')
    assert.ok(await readQuiz(id))
    await more.getByLabel('Quiz title').fill('More quiz')
    await more.getByRole('button', { name: 'Delete quiz' }).click()
    await says(owner, 'Quiz deleted.')
    assert.equal(await readQuiz(id), null)
    const published = await addQuiz({ title: 'Was published' })
    const [{ id: _question, ...question }] = await check(db.from('quiz_questions').select('*').eq('quiz_id', source).eq('active', true).limit(1))
    await check(db.from('quiz_questions').insert({ ...question, quiz_id: published }))
    for (const state of [true, false]) await check(db.from('course_quizzes').update({ published: state }).eq('id', published))
    assert.ok((await readQuiz(published)).first_published_at)
    await open(owner, base + published)
    await more.locator('summary').click()
    assert.equal(await more.getByRole('button', { name: 'Delete quiz' }).count(), 0)
  })

  await t.test('on a phone, the title of a published final assessment is not cut', async () => {
    const id = await addQuiz({ title: 'Platform fundamentals final assessment', is_final: true })
    const [{ id: _question, ...question }] = await check(db.from('quiz_questions').select('*').eq('quiz_id', source).eq('active', true).limit(1))
    await check(db.from('quiz_questions').insert({ ...question, quiz_id: id }))
    await check(db.from('course_quizzes').update({ published: true }).eq('id', id))
    await open(owner, base + id, phone)
    const header = shown(owner, '.editor-title')
    for (const label of ['Published', 'Final assessment']) await header.getByText(label, { exact: true }).waitFor()
    const [needs, has] = await header.locator('h1').evaluate(el => [el.scrollWidth, el.clientWidth])
    assert.ok(needs <= has, `the title needs ${needs}px and has ${has}px`)
    await noSideways(owner, 'published final assessment')
  })

  await t.test('results are a table on a desktop and labelled rows on a phone', async () => {
    const [{ quiz_id }] = await check(db.from('quiz_attempts').select('quiz_id,course_quizzes!inner(course_id)').not('submitted_at', 'is', null).not('course_quizzes.course_id', 'is', null).limit(1))
    const { course_id } = await readQuiz(quiz_id)
    for (const size of sizes) {
      await open(admin, '/dashboard/courses/' + course_id + '/quiz/' + quiz_id + '?view=results', size)
      const cell = shown(admin, '.quiz-attempts-table td[data-label=Score]').first()
      await cell.waitFor()
      assert.equal(await cell.evaluate(el => getComputedStyle(el, '::before').content), size === phone ? '"Score"' : 'none')
      await noSideways(admin, 'quiz results')
      await shown(admin, 'main').getByRole('heading', { name: 'Unlock extra attempts' }).waitFor()
      await open(admin, '/dashboard/courses/' + course_id + '/quiz/' + quiz_id + '?view=questions', size)
      await shown(admin, '.quiz-tabs').waitFor()
      await noSideways(admin, 'quiz questions')
    }
  })
})

test('one learner: tabs, actions under More, and finance only for the Super Admin', { timeout: 120000 }, async t => {
  const { app, owner, admin, open, undo } = await start(t)
  const email = 'staff-screens-' + Date.now() + '@seed.test'
  const { user } = await check(db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: 'Staff Screens Learner' } }))
  const course = await makeCourse(undo, { title: 'Learner tabs course', status: 'published' })
  undo.push(async () => {
    for (const table of ['course_access_history', 'course_enrolments', 'course_orders']) await check(db.from(table).delete().eq('learner_id', user.id))
  })
  const base = '/dashboard/learners/' + user.id
  const enrolment = () => check(db.from('course_enrolments').select('*').eq('learner_id', user.id).eq('course_id', course).maybeSingle())
  const tab = (page, name) => shown(page, '.quiz-tabs').getByRole('link', { name, exact: true })
  const saved = async (page, wanted) => {
    await page.waitForURL(at => at.searchParams.get('result') === 'saved' && at.searchParams.get('tab') === wanted)
    await says(page, 'Change saved.')
  }

  await t.test('four tabs for both roles, nothing sideways, the name in the title', async () => {
    for (const page of [owner, admin]) for (const size of sizes) {
      await open(page, base, size)
      await tab(page, 'Courses').waitFor()
      for (const [name, key] of [['Courses', 'courses'], ['Lessons and quizzes', 'activity'], ['Attendance', 'attendance'], ['Certificates and account', 'account']]) {
        await open(page, base + (key === 'courses' ? '' : '?tab=' + key), size)
        await tab(page, name).and(page.locator('[aria-current=page]')).waitFor()
        await noSideways(page, name)
        await page.waitForFunction(() => /^Staff Screens Learner|^staff-screens-/.test(document.title))
        const finance = shown(page, 'main').getByRole('button', { name: /access|account|certificate if/i }).or(shown(page, 'main').locator('.row-more, .quiz-more')).or(shown(page, 'main').getByRole('link', { name: 'Issue a reward coupon' }))
        if (page === admin) assert.equal(await finance.count(), 0, name + ' shows a finance action to an admin')
      }
    }
  })

  let grantPost
  await t.test('grant, expiry and revoke work from the Courses tab, and a refusal keeps the text', async () => {
    await open(owner, base, desktop)
    const grant = shown(owner, 'details').filter({ hasText: 'Grant course access' })
    assert.notEqual(await grant.getAttribute('open'), null, 'open when there is no course yet')
    await grant.getByLabel('Course').selectOption(course)
    await grant.getByLabel('Reason').fill('   ')
    await grant.getByRole('button', { name: 'Grant access' }).click()
    await grant.getByRole('alert').getByText('Enter a reason, up to 500 characters.').waitFor()
    assert.equal(await owner.evaluate(() => document.activeElement.name), 'reason')
    assert.equal(await grant.getByLabel('Course').inputValue(), course)
    assert.equal(await enrolment(), null)
    await grant.getByLabel('Reason').fill('Staff screens test')
    owner.on('request', request => { if (request.method() === 'POST' && request.headers()['next-action']) grantPost ??= request })
    await grant.getByRole('button', { name: 'Grant access' }).click()
    await saved(owner, 'courses')
    assert.ok(await enrolment())

    const row = shown(owner, '.learner-rows > li').filter({ hasText: 'Learner tabs course' }).first()
    assert.equal(await row.getByRole('button', { name: 'Revoke access' }).isVisible(), false)
    await row.getByText('More', { exact: true }).click()
    await row.locator('[name=expiry]').fill('2027-06-30')
    await row.getByLabel('Reason').first().fill('Longer access')
    await row.getByRole('button', { name: 'Save access expiry' }).click()
    await owner.waitForFunction(() => document.querySelector('main')?.innerText.includes('Access ends 30 Jun 2027'))
    await saved(owner, 'courses')
    assert.match((await enrolment()).expires_at, /^2027-06-30T18:29:59/)
    if (!await row.getByRole('button', { name: 'Revoke access' }).isVisible()) await row.getByText('More', { exact: true }).click()
    await row.getByLabel('Reason').last().fill('Test over')
    await row.getByRole('button', { name: 'Revoke access' }).click()
    await shown(owner, '.learner-rows').getByText(/^Revoked/).waitFor()
    assert.ok((await enrolment()).revoked_at)
  })

  await t.test('paid access that was revoked is restored from the Courses tab, by the Super Admin only', async () => {
    const order = await check(db.from('course_orders').insert({ course_id: course, learner_id: user.id, amount_paise: 100000,
      item_title: 'Learner tabs course', status: 'approved' }).select('id').single())
    await check(db.from('course_enrolments').update({ source_order_id: order.id, revoked_at: new Date().toISOString() }).eq('learner_id', user.id).eq('course_id', course))
    await open(admin, base, desktop)
    await shown(admin, '.learner-rows').getByText(/^Revoked/).waitFor()
    assert.equal(await admin.getByText('Restore paid access').count(), 0)
    await open(owner, base, desktop)
    const row = shown(owner, '.learner-rows > li').filter({ hasText: 'Learner tabs course' }).first()
    assert.equal(await row.getByRole('button', { name: 'Restore access' }).isVisible(), false)
    await row.getByText('More', { exact: true }).click()
    await row.getByLabel('Reason').fill('Paid, revoked by mistake')
    await row.getByRole('button', { name: 'Restore access' }).click()
    await saved(owner, 'courses')
    assert.equal((await enrolment()).revoked_at, null)
  })

  await t.test('certificate and account actions work from their tab', async () => {
    await check(db.from('course_enrolments').update({ revoked_at: null, revoked_by: null }).eq('learner_id', user.id).eq('course_id', course))
    await open(owner, base + '?tab=account', phone)
    await shown(owner, 'main').getByLabel('Course').selectOption(course)
    await owner.getByRole('button', { name: 'Issue certificate if eligible' }).click()
    await owner.getByRole('alert').getByText('The learner does not yet meet the certificate requirements.').waitFor()
    assert.equal(await shown(owner, 'main').getByLabel('Course').inputValue(), course)
    assert.ok(await shown(owner, 'main').getByRole('link', { name: 'Issue a reward coupon' }).isVisible())
    for (const [word, off] of [['Deactivate', true], ['Reactivate', false]]) {
      await shown(owner, '.quiz-more summary').getByText(word + ' account').click()
      await shown(owner, '.quiz-more').getByLabel('Reason').fill('Staff screens test')
      await shown(owner, '.quiz-more').getByRole('button', { name: word + ' account' }).click()
      await shown(owner, '.quiz-chip').getByText(off ? 'Account deactivated' : 'Account active').waitFor()
      await saved(owner, 'account')
    }
    const me = (await check(db.auth.admin.listUsers({ perPage: 1000 }))).users.find(one => one.email === 'super@worxana.test').id
    await open(owner, '/dashboard/learners/' + me + '?tab=account')
    await shown(owner, 'main').getByRole('heading', { name: 'Certificates', exact: true }).waitFor()
    assert.equal(await shown(owner, 'main').getByText('Deactivate account').count(), 0, 'nobody deactivates themself')
  })

  await t.test('an admin who sends the same grant is refused', async () => {
    await check(db.from('course_enrolments').delete().eq('learner_id', user.id))
    const headers = Object.fromEntries(Object.entries(await grantPost.allHeaders()).filter(([key]) => !key.startsWith(':') && !['cookie', 'content-length', 'host'].includes(key)))
    const response = await admin.context().request.post(app + base, { headers, data: grantPost.postDataBuffer() })
    assert.equal(response.status(), 404)
    assert.equal(await enrolment(), null)
  })
})

test('payments: one search box, stage buttons and cancellation requests', { timeout: 120000 }, async t => {
  const { app, browser, owner, admin, open, undo } = await start(t)
  const stamp = String(Date.now())
  const email = 'staff-pay-' + stamp + '@seed.test'
  const { user } = await check(db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: 'Payer ' + stamp } }))
  // One learner can have one open order per course, so 27 requests need 27 courses.
  const [{ id: _id, ...seed }] = await check(db.from('courses').select('*').eq('title', 'ServiceNow Platform Fundamentals').limit(1))
  const courses = await check(db.from('courses').insert(Array.from({ length: 28 }, (_, index) =>
    ({ ...seed, certificate_signature_path: null, title: 'Payment course ' + index, status: 'draft' }))).select('id'))
  undo.push(async () => {
    await check(db.from('course_orders').delete().eq('learner_id', user.id))
    await check(db.from('courses').delete().in('id', courses.map(course => course.id)))
    await db.auth.admin.deleteUser(user.id)
  })
  const orders = await check(db.from('course_orders').insert(courses.map((course, index) => ({
    course_id: course.id, learner_id: user.id, amount_paise: 100000 + index, item_title: 'Payment course ' + index,
    cancellation_requested_at: index < 27 ? new Date().toISOString() : null, cancellation_request_reason: index < 27 ? 'Test request' : null,
  }))).select('id,item_title'))
  const plain = orders.find(order => order.item_title === 'Payment course 27')
  const [event] = await check(db.from('bank_payment_events').select('reference,order_id').eq('kind', 'payment').limit(1))
  const rows = page => shown(page, '.order-row')
  const look = async (page, text) => {
    await shown(page, 'main').getByRole('searchbox').fill(text)
    await shown(page, 'main').getByRole('button', { name: 'Search', exact: true }).click()
    await page.waitForURL(at => at.searchParams.get('search') === text)
  }

  await t.test('the first order is on the first view, with no Approve on the row', async () => {
    for (const size of sizes) {
      await open(owner, '/dashboard/orders', size)
      const box = await rows(owner).first().boundingBox()
      const bar = await owner.evaluate(() => Math.min(innerHeight, ...[...document.querySelectorAll('nav')].filter(nav => getComputedStyle(nav).position === 'fixed' && nav.getClientRects().length).map(nav => nav.getBoundingClientRect().top).filter(top => top > innerHeight / 2)))
      assert.ok(box.y + box.height <= bar, 'first order ends at ' + (box.y + box.height) + ' of ' + bar)
      assert.equal(await rows(owner).getByRole('button').count(), 0)
      await noSideways(owner, 'payments')
    }
  })

  await t.test('finds an order by name, email, order number and bank reference, and says how', async () => {
    await open(owner, '/dashboard/orders', desktop)
    for (const [text, how, id] of [
      ['Payer ' + stamp, 'name or email', null], [email, 'name or email', null],
      [plain.id.slice(0, 8).toUpperCase(), 'order number or bank reference', plain.id], [event.reference, 'order number or bank reference', event.order_id],
    ]) {
      await look(owner, text)
      await shown(owner, '.payment-active').filter({ hasText: text }).getByText(how).waitFor()
      if (id) assert.deepEqual(await rows(owner).locator('h2 a').evaluateAll(links => links.map(link => link.getAttribute('href'))), ['/dashboard/orders/' + id])
      else assert.equal(await rows(owner).count(), 25)
      const csv = await owner.request.get(app + '/dashboard/orders/export?search=' + encodeURIComponent(text))
      assert.equal(csv.status(), 200)
      assert.equal((await csv.text()).includes(event.reference), id === event.order_id, 'the CSV uses the same choice for ' + text)
      if (id === event.order_id) {
        const paid = await check(db.from('bank_payment_events').select('amount_paise').eq('order_id', id).eq('kind', 'payment'))
        const gross = '₹' + (paid.reduce((sum, row) => sum + row.amount_paise, 0) / 100).toLocaleString('en-IN')
        await shown(owner, 'summary').getByText('Collection totals and export').click()
        assert.ok((await shown(owner, '.workspace-metrics dd').first().innerText()).startsWith(gross), 'totals cover only the order found')
        const others = await check(db.from('bank_payment_events').select('reference').neq('order_id', id))
        const text = await csv.text()
        for (const other of others) assert.equal(text.includes(other.reference), false, 'the CSV leaves out other orders')
      }
    }
    await look(owner, 'nobody-' + stamp)
    await shown(owner, '.payment-active').getByText(/^No name, email, order number or bank reference/).waitFor()
    assert.equal(await rows(owner).count(), 0)
    await shown(owner, '.payment-active').getByRole('link', { name: 'Clear' }).click()
    await owner.waitForURL(app + '/dashboard/orders')
  })

  await t.test('cancellation requests only, on both pages, without totals or export', async () => {
    await open(owner, '/dashboard/orders?search=' + encodeURIComponent(email), phone)
    await shown(owner, '.quiz-tabs').getByRole('link', { name: 'Cancellation requests' }).click()
    await owner.waitForURL(at => at.searchParams.get('status') === 'cancellation' && at.searchParams.get('search') === email)
    await shown(owner, '.quiz-tabs a[aria-current]').getByText('Cancellation requests').waitFor()
    await rows(owner).nth(24).waitFor()
    assert.equal(await rows(owner).getByText('Cancellation requested').count(), 25)
    assert.equal(await shown(owner, 'summary').getByText('Collection totals and export').count(), 0)
    await shown(owner, 'main').getByRole('link', { name: 'Next page' }).click()
    await owner.waitForURL(at => at.searchParams.get('page') === '2')
    await owner.waitForFunction(() => [...document.querySelectorAll('.order-row')].filter(row => row.getClientRects().length).length === 2)
    assert.equal(await rows(owner).getByText('Cancellation requested').count(), 2)
    assert.equal((await owner.request.get(app + '/dashboard/orders/export?status=cancellation')).status(), 400)
  })

  await t.test('old addresses still work and More filters opens when in use', async () => {
    await open(owner, '/dashboard/orders?candidate=' + encodeURIComponent(email) + '&status=pending&amount=1000.27', desktop)
    assert.equal(await rows(owner).count(), 1)
    assert.equal(await shown(owner, 'main').getByRole('searchbox').inputValue(), email)
    assert.notEqual(await shown(owner, '.finance-advanced').getAttribute('open'), null)
    await open(owner, '/dashboard/orders?reference=' + event.reference)
    assert.equal(await rows(owner).count(), 1)
    await open(owner, '/dashboard/orders?status=paid')
    await shown(owner, '.quiz-tabs a[aria-current]').getByText('To approve').waitFor()
  })

  await t.test('an order to approve shows its bank details, then Approve, on the first view', async () => {
    const [paid] = await check(db.from('course_orders').select('id').eq('status', 'paid').limit(1))
    for (const size of sizes) {
      await open(owner, '/dashboard/orders/' + paid.id, size)
      const button = await shown(owner, 'main').getByRole('button', { name: /^Approve .* access$/ }).boundingBox()
      const bank = await shown(owner, 'main').getByText(/Bank statement date/).first().boundingBox()
      assert.ok(bank.y < button.y && button.y + button.height <= size.height, 'Approve ends at ' + (button.y + button.height))
    }
  })

  await t.test('an admin gets 404 and a learner cannot use a staff filter', async () => {
    assert.equal((await open(admin, '/dashboard/orders?status=cancellation')).status(), 404)
    const learner = await signedInPage(browser, app, email)
    const mine = async query => {
      await open(learner, '/dashboard/orders' + query, desktop)
      await rows(learner).first().waitFor()
      return rows(learner).locator('h2').allInnerTexts()
    }
    const all = await mine('')
    assert.equal(all.length, 25)
    for (const query of ['?status=cancellation', '?search=nobody', '?candidate=nobody', '?reference=nobody', '?amount=1']) assert.deepEqual(await mine(query), all, query)
    assert.equal(await shown(learner, 'main').getByRole('searchbox').count(), 0)
    assert.equal((await learner.request.get(app + '/dashboard/orders/export')).status(), 404)
  })
})

test('marking: quiz results to release', { timeout: 120000 }, async t => {
  const { app, browser, owner, admin, open, undo } = await start(t)
  const stamp = String(Date.now())
  const people = await check(db.auth.admin.listUsers({ perPage: 1000 })).then(({ users }) => users)
  const learner = people.find(user => user.email === 'learner@worxana.test').id
  const course = await makeCourse(undo, { title: 'Release course ' + stamp, status: 'draft', notify_results: false })
  const [{ id: _id, first_published_at: _first, ...seed }] = await check(db.from('course_quizzes').select('*').eq('kind', 'graded').eq('published', true).not('course_id', 'is', null).limit(1))
  const made = []
  undo.push(async () => {
    for (const table of ['quiz_attempts', 'timed_quiz_sittings', 'quiz_questions']) await check(db.from(table).delete().in('quiz_id', made))
    await check(db.from('course_quizzes').delete().in('id', made))
  })
  const quiz = async (name, changes = {}, { attempt = true, pending = 0 } = {}) => {
    const title = name + ' ' + stamp
    const { id } = await check(db.from('course_quizzes').insert({ ...seed, course_id: course, lesson_id: null, published: false, is_final: false,
      result_timing: 'release', results_release_at: null, title, ...changes }).select('id').single())
    made.push(id)
    if (!attempt) return { id, title }
    const course_id = changes.practice_course_id ? null : course
    const results = Object.fromEntries(Array.from({ length: pending }, (_, index) => [crypto.randomUUID(),
      { kind: 'text', index, marks: 2, answer: 'Written answer', prompt: 'Explain ' + index, pending: true, model_answer: '' }]))
    const sitting = await check(db.from('timed_quiz_sittings').insert({ quiz_id: id, course_id, learner_id: learner, publication_version: 1,
      submitted_at: new Date().toISOString(), results }).select('id').single())
    await check(db.from('quiz_attempts').insert({ id: sitting.id, quiz_id: id, course_id, learner_id: learner, correct_count: 0, question_count: 1,
      status: pending ? 'pending_review' : 'graded' }))
    return { id, title }
  }
  const waiting = async page => (await (await page.request.get(app + '/api/staff-waiting')).json()).rows.find(row => row.key === 'results')?.count ?? 0
  const before = await waiting(admin)
  const held = await quiz('Held', {}, { pending: 2 })
  const dated = await quiz('Dated', { results_release_at: '2099-01-02T04:30:00Z' })
  const untaken = await quiz('Untaken', {}, { attempt: false })
  const instant = await quiz('Instant', { result_timing: 'submit' })
  const row = (page, { title }) => shown(page, '#results-to-release li').filter({ hasText: title })

  await t.test('lists held quizzes with attempts, counts only those nobody has dated', async () => {
    for (const [page, size] of [[owner, desktop], [admin, phone]]) {
      await open(page, '/dashboard/marking', size)
      await row(page, held).getByText('Release course ' + stamp + ' · 1 attempt · 2 answers still to mark').waitFor()
      await row(page, dated).getByText(/Releases by itself on 2 Jan 2099/).waitFor()
      for (const other of [untaken, instant]) assert.equal(await row(page, other).count(), 0, other.title)
      assert.equal(await waiting(page), before + 1)
      await noSideways(page, 'marking')
    }
  })

  await t.test('a practice set is never listed', async () => {
    const source = await check(db.from('course_quizzes').insert({ title: 'Practice held ' + stamp, kind: 'practice', is_final: false, practice_audience: 'course',
      practice_course_id: course, practice_topic: 'Topic', result_timing: 'release' }).select('id').single())
    made.push(source.id)
    await check(db.from('quiz_attempts').insert({ quiz_id: source.id, learner_id: learner, course_id: null, id: crypto.randomUUID(), correct_count: 0, question_count: 1 }))
    await open(admin, '/dashboard/marking', desktop)
    assert.equal(await row(admin, { title: 'Practice held ' + stamp }).count(), 0)
    assert.equal(await waiting(admin), before + 1)
  })

  await t.test('release asks once, says answers are unmarked, then the quiz leaves the list', async () => {
    await open(admin, '/dashboard/marking', phone)
    await row(admin, held).locator('summary').click()
    await row(admin, held).getByText('2 answers are not marked yet.').waitFor()
    await row(admin, held).getByText('This cannot be undone.').waitFor()
    assert.equal((await check(db.from('course_quizzes').select('results_release_at').eq('id', held.id).single())).results_release_at, null)
    await row(admin, held).getByRole('button', { name: 'Yes, release now' }).click()
    await admin.waitForURL(at => at.searchParams.get('status') === 'released')
    await says(admin, 'Results released. Learners who took the quiz can see them now.')
    assert.equal(await row(admin, held).count(), 0)
    assert.equal(await waiting(admin), before)
    assert.ok(Date.parse((await check(db.from('course_quizzes').select('results_release_at').eq('id', held.id).single())).results_release_at) <= Date.now() + 5000)
  })

  await t.test('a learner has no access', async () => {
    const page = await signedInPage(browser, app, 'learner@worxana.test')
    assert.equal((await open(page, '/dashboard/marking', desktop)).status(), 404)
    assert.notEqual((await page.request.get(app + '/api/staff-waiting')).status(), 200)
  })
})

test('platform settings open one topic at a time', { timeout: 100000 }, async t => {
  const { app, owner: page, admin, open, undo } = await start(t)
  const topics = ['Brand', 'Support contact', 'Invoices', 'Payments', 'Home page']
  const current = () => shown(page, '.quiz-tabs a[aria-current]').innerText()
  const [saved] = await check(db.from('platform_settings').select('*').limit(1))
  undo.push(() => check(db.from('platform_settings').update({ footer_line: saved.footer_line, support_phone: saved.support_phone }).eq('id', saved.id)))

  await t.test('each topic has its address, one form and its own Save', async () => {
    for (const size of sizes) for (const [index, id] of ['brand', 'support', 'invoices', 'payments', 'home'].entries()) {
      await open(page, '/dashboard/settings?topic=' + id, size)
      await shown(page, '.quiz-tabs a').first().waitFor()
      assert.deepEqual(await shown(page, '.quiz-tabs a').allInnerTexts(), topics)
      assert.equal(await current(), topics[index])
      assert.equal(await shown(page, 'main form').count(), 1)
      await shown(page, 'main').getByRole('button', { name: 'Save ' + topics[index].toLowerCase(), exact: true }).waitFor()
      await noSideways(page, 'settings ' + id)
    }
  })

  await t.test('on a phone, moving through the fields with Tab never puts one behind the bottom menu', async () => {
    for (const id of ['brand', 'support', 'invoices', 'payments', 'home']) {
      await open(page, '/dashboard/settings?topic=' + id, phone)
      const form = shown(page, 'main form')
      await form.locator(':is(input:not([type=hidden]), textarea)').first().focus()
      let steps = 0
      for (; steps < 40; steps++) {
        const field = await page.evaluate(() => {
          const el = document.activeElement
          if (!el.closest('main form')) return null
          const box = el.getBoundingClientRect(), style = getComputedStyle(el)
          // In a tall text box the line being typed counts: the browser keeps that line in view.
          const end = el.tagName === 'TEXTAREA' ? box.top + parseFloat(style.paddingTop) + parseFloat(style.fontSize) * 1.5 : box.bottom
          return { name: el.name || el.textContent.trim(), end, menu: document.querySelector('nav.tab-bar').getBoundingClientRect().top }
        })
        if (!field) break
        assert.ok(field.end <= field.menu + 1, `${id}: ${field.name} ends at ${field.end}, the menu starts at ${field.menu}`)
        await page.keyboard.press('Tab')
      }
      assert.ok(steps > 1 && steps < 40, id)
    }
  })

  await t.test('old # links open their topic, also when already on the page', async () => {
    for (const [id, label] of [['support', 'Support contact'], ['invoices', 'Invoices'], ['payments', 'Payments'], ['home', 'Home page'], ['brand', 'Brand']]) {
      await page.goto('about:blank')
      await open(page, '/dashboard/settings#' + id, desktop)
      await page.waitForURL(at => at.searchParams.get('topic') === id)
      await shown(page, '.quiz-tabs a[aria-current]').filter({ hasText: label }).waitFor()
    }
    await page.evaluate(() => { location.hash = '#invoices' })
    await shown(page, '.quiz-tabs a[aria-current]').filter({ hasText: 'Invoices' }).waitFor()
  })

  await t.test('an empty setting says Not set and stays empty', async () => {
    await open(page, '/dashboard/settings?topic=invoices', phone)
    const label = shown(page, 'label').filter({ hasText: 'GSTIN' })
    assert.equal(await label.locator('input').inputValue(), saved.invoice_gstin ?? '')
    if (!saved.invoice_gstin) await label.getByText('Not set').waitFor()
  })

  await t.test('leaving with typed text asks first, saving stays on the topic', async () => {
    await open(page, '/dashboard/settings?topic=brand', desktop)
    await page.getByLabel('Footer line').fill('Topic test footer')
    let asked = 0
    const refuse = dialog => { asked++; return dialog.dismiss() }
    page.on('dialog', refuse)
    await shown(page, '.quiz-tabs a').filter({ hasText: 'Invoices' }).click()
    assert.equal(asked, 1)
    assert.equal(await current(), 'Brand')
    assert.equal(await page.getByLabel('Footer line').inputValue(), 'Topic test footer')
    await page.getByRole('button', { name: 'Save brand' }).click()
    await says(page, 'Brand saved.')
    assert.equal(await current(), 'Brand')
    assert.equal((await check(db.from('platform_settings').select('footer_line').eq('id', saved.id).single())).footer_line, 'Topic test footer')
    await shown(page, '.quiz-tabs a').filter({ hasText: 'Support contact' }).click()
    await page.waitForURL(at => at.searchParams.get('topic') === 'support')
    assert.equal(asked, 1, 'nothing to warn about after saving')
    page.off('dialog', refuse)
  })

  await t.test('a refused save keeps the text, gives the reason and goes to the field', async () => {
    await open(page, '/dashboard/settings?topic=support', phone)
    const linkedin = page.getByLabel('LinkedIn')
    await shown(page, 'summary').filter({ hasText: 'Social links' }).click()
    await page.getByLabel('Phone').fill('+91 90000 00000')
    await linkedin.fill('https://example.com/not-linkedin')
    await shown(page, 'summary').filter({ hasText: 'Social links · 1 of 4 set' }).click()
    await page.getByRole('button', { name: 'Save support contact' }).click()
    await shown(page, '.form-error[role=alert]').waitFor()
    assert.equal(await linkedin.inputValue(), 'https://example.com/not-linkedin')
    assert.equal(await page.getByLabel('Phone').inputValue(), '+91 90000 00000')
    assert.equal(await page.evaluate(() => document.activeElement.name), 'social_linkedin')
    assert.equal((await check(db.from('platform_settings').select('support_phone').eq('id', saved.id).single())).support_phone, saved.support_phone)
  })

  await t.test('the home page cards open on their own and save with the topic', async () => {
    await open(page, '/dashboard/settings?topic=home', phone)
    assert.equal(await shown(page, '[name^=card_]').count(), 0)
    await shown(page, 'summary').filter({ hasText: 'Card 2' }).click()
    assert.equal(await page.locator('[name=card_2_title]').inputValue(), saved.card_2_title ?? '')
    assert.equal(await shown(page, '[name^=card_]').count(), 2)
  })

  await t.test('an Admin has no settings', async () => {
    for (const path of ['/dashboard/settings', '/dashboard/settings?topic=payments']) assert.equal((await open(admin, path, desktop)).status(), 404)
  })
  assert.ok(app)
})

test('accounts open in place and the audit log is short', { timeout: 110000 }, async t => {
  const { owner: page, admin, open, undo } = await start(t)
  const stamp = String(Date.now())
  const emails = Array.from({ length: 27 }, (_, index) => `acct-${stamp}-${String(index).padStart(2, '0')}@seed.test`)
  const made = await Promise.all(emails.map(async email => (await check(db.auth.admin.createUser({ email, email_confirm: true,
    user_metadata: { full_name: 'Listed ' + email.slice(19, 21) } }))).user))
  undo.push(async () => {
    await check(db.from('learner_notifications').delete().in('learner_id', made.map(user => user.id)))
    await check(db.from('profiles').delete().in('id', made.map(user => user.id)))
    for (const { id } of made) await check(db.auth.admin.deleteUser(id))
  })
  const list = '/dashboard/access?search=' + stamp
  const last = made[26]
  const role = async id => (await check(db.from('profiles').select('role,deactivated_at').eq('id', id).single()))
  const item = email => shown(page, '.account-list > li').filter({ hasText: email })

  await t.test('an account from page 2 opens with its name and email, one at a time', async () => {
    for (const size of sizes) {
      await open(page, list, size)
      await item(emails[24]).waitFor()
      assert.equal(await shown(page, '.account-list > li').count(), 25)
      assert.equal(await shown(page, 'main input[type=email]').count(), 0, 'nobody types the email')
      await page.getByRole('link', { name: 'Next page' }).click()
      await page.waitForURL(at => at.searchParams.get('accounts') === '2')
      for (const email of [emails[25], emails[26]]) {
        await item(email).locator('> a').click()
        await item(email).locator('.account-open').waitFor()
        assert.equal(await shown(page, '.account-open').count(), 1)
      }
      await noSideways(page, 'accounts')
      const panel = shown(page, '.account-open')
      for (const summary of ['Change access level', 'Deactivate or reactivate', 'Manual password recovery']) {
        await panel.locator('summary').filter({ hasText: summary }).click()
        assert.equal(await panel.locator('details[open]').count(), 1)
      }
    }
  })

  await t.test('changes its access level and status, and comes back to the same place', async () => {
    await open(page, list + '&accounts=2&account=' + last.id, phone)
    const panel = shown(page, '.account-open')
    await panel.locator('summary').filter({ hasText: 'Change access level' }).click()
    await panel.getByLabel('Access level').selectOption('admin')
    await panel.getByRole('button', { name: 'Save access level' }).click()
    await panel.getByText('Account role saved.', { exact: true }).waitFor()
    assert.equal((await role(last.id)).role, 'admin')
    const at = new URL(page.url()).searchParams
    assert.deepEqual([at.get('search'), at.get('accounts'), at.get('account')], [stamp, '2', last.id])
    await panel.locator('summary').filter({ hasText: 'Deactivate or reactivate' }).click()
    await panel.getByLabel('Account status').selectOption('inactive')
    await panel.getByLabel('Reason').fill('Test ' + stamp)
    await panel.getByRole('button', { name: 'Save account status' }).click()
    await panel.getByText('Account status saved.', { exact: true }).waitFor()
    assert.ok((await role(last.id)).deactivated_at)
  })

  // The hidden fields are the page's word only. The server and the database decide.
  await t.test('a changed id or email gets round no limit', async () => {
    const owner = (await check(db.auth.admin.listUsers({ perPage: 1000 }))).users.find(user => user.email === 'super@worxana.test')
    const send = async (email, fields, button) => {
      await open(page, list + '&account=' + made[0].id, desktop)
      const panel = shown(page, '.account-open')
      await panel.locator('summary').filter({ hasText: button === 'Save access level' ? 'Change access level' : 'Deactivate or reactivate' }).click()
      const form = panel.locator('form').filter({ has: page.getByRole('button', { name: button }) })
      await form.locator('[name=email]').evaluate((input, value) => { input.value = value }, email)
      for (const [name, value] of Object.entries(fields)) {
        const field = form.locator(`[name=${name}]`)
        await (await field.evaluate(el => el.tagName) === 'SELECT' ? field.selectOption(value) : field.fill(value))
      }
      await form.getByRole('button', { name: button }).click()
      await form.locator('.form-error').waitFor()
      return { form, text: await form.locator('.form-error').innerText() }
    }
    assert.match((await send(owner.email, { role: 'learner' }, 'Save access level')).text, /second Super Admin/)
    const status = await send(owner.email, { state: 'inactive', reason: 'Kept reason' }, 'Save account status')
    assert.match(status.text, /second Super Admin/)
    assert.equal(await status.form.locator('[name=reason]').inputValue(), 'Kept reason', 'a refusal keeps the text')
    assert.deepEqual(await role(owner.id), { role: 'super_admin', deactivated_at: null })
    assert.match((await send('nobody-' + stamp + '@seed.test', { role: 'admin' }, 'Save access level')).text, /No verified account/)
    const blank = await send(emails[0], { state: 'inactive', reason: '   ' }, 'Save account status')
    assert.match(blank.text, /reason/)
    assert.equal(await page.evaluate(() => document.activeElement.name), 'reason')
    assert.deepEqual(await role(made[0].id), { role: 'learner', deactivated_at: null })
  })

  await t.test('an unknown account opens nothing, an empty search offers all accounts', async () => {
    await open(page, '/dashboard/access?account=' + crypto.randomUUID(), desktop)
    assert.equal(await shown(page, '.account-open').count(), 0)
    await open(page, '/dashboard/access?search=nobody-' + stamp, phone)
    await page.getByRole('link', { name: 'Show all accounts' }).click()
    await page.waitForURL(at => !at.search)
  })

  await t.test('the log shows 20 short rows with who, when and what, details on opening', async () => {
    for (const size of sizes) {
      await open(page, '/dashboard/access?view=log', size)
      const rows = shown(page, '.audit-list > li')
      assert.equal(await rows.count(), 20)
      assert.equal(await page.locator('.audit-list details[open]').count(), 0)
      const status = rows.filter({ hasText: 'Account status' }).first()
      assert.match(await status.locator('summary').innerText(), /IST[\s\S]+Updated · Account status/)
      await status.locator('summary').click()
      await status.getByText('Test ' + stamp).waitFor()
      await noSideways(page, 'audit log')
    }
    const first = await shown(page, '.audit-list > li').first().innerText()
    await page.getByRole('link', { name: 'Next page' }).click()
    await page.waitForURL(at => at.searchParams.get('page') === '2')
    assert.ok(first)
    for (const path of ['/dashboard/access', '/dashboard/access?view=log']) assert.equal((await open(admin, path, desktop)).status(), 404)
  })
})

test('analytics opens one short tab at a time', { timeout: 240000 }, async t => {
  const { owner, admin, open } = await start(t)
  const at = '/dashboard/analytics'
  const tabs = {
    overview: ['Enrolments over time', 'Active learners per week', 'Learners who need attention'],
    courses: ['Course progress', 'Lesson drop-off', 'Attendance', 'Learners'],
    quizzes: ['Quizzes', 'Hardest questions', 'Practice by set', 'Practice by topic'],
    revenue: ['Money collected', 'By course', 'By coupon'],
  }
  const headings = page => page.locator('main h2').filter({ visible: true }).allTextContents()

  await t.test('each tab shows its own parts, fits, and stays under four screens', async () => {
    for (const size of sizes) for (const [tab, wanted] of Object.entries(tabs)) {
      await open(owner, `${at}?tab=${tab}`, size)
      await shown(owner, `h2:text-is("${wanted[0]}")`).first().waitFor()
      assert.deepEqual(await headings(owner), wanted, tab)
      await noSideways(owner, `analytics ${tab} at ${size.width}px`)
      const fit = await owner.evaluate(() => ({
        boxes: [...document.querySelectorAll('.chart-box')].every(box => box.scrollWidth <= box.clientWidth + 1),
        screens: document.documentElement.scrollHeight / innerHeight,
        small: [...document.querySelectorAll('.chart text')].filter(text => text.getClientRects().length)
          .filter(text => parseFloat(getComputedStyle(text).fontSize) * text.closest('svg').getScreenCTM().a < 10).length,
      }))
      assert.ok(fit.boxes, `${tab}: charts fit at ${size.width}px`)
      assert.equal(fit.small, 0, `${tab}: chart text is at least 10px at ${size.width}px`)
      assert.ok(fit.screens < 4, `${tab} is ${fit.screens.toFixed(1)} screens at ${size.width}px`)
    }
  })

  await t.test('"Analytics" is written once above the tabs\' content', async () => {
    await open(owner, at, desktop)
    await shown(owner, '.analytics-metrics').first().waitFor()
    assert.equal(await owner.locator('main').getByText('Analytics', { exact: true }).filter({ visible: true }).count(), 1)
  })

  await t.test('filters are one row on a laptop and one button on a phone', async () => {
    await open(owner, at + '?range=90', desktop)
    await shown(owner, '.analytics-metrics').first().waitFor()
    const toggle = owner.getByRole('button', { name: /^Filters/ }).filter({ visible: true })
    assert.equal(await toggle.count(), 0)
    await owner.setViewportSize(phone)
    assert.equal(await toggle.textContent(), 'Filters · 1 on')
    const period = owner.locator('.analytics-filters select[name="range"]').filter({ visible: true })
    assert.equal(await period.count(), 0, 'closed to start with')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    await period.selectOption('7')
    await owner.getByRole('button', { name: 'Show', exact: true }).filter({ visible: true }).click()
    await owner.waitForURL(/range=7/)
  })

  await t.test('filters stay when the tab changes, and each table keeps its CSV', async () => {
    await open(owner, at + '?range=90', desktop)
    const views = owner.getByRole('navigation', { name: 'Analytics views' }).filter({ visible: true })
    const csv = { Courses: ['attendance', 'learners'], Quizzes: ['quizzes', 'hardest', 'practice-sets', 'practice-topics'],
      Revenue: ['revenue-series', 'revenue-courses', 'revenue-coupons'] }
    for (const [name, tables] of Object.entries(csv)) {
      await views.getByRole('link', { name, exact: true }).click()
      await owner.waitForURL(new RegExp('tab=' + name.toLowerCase()))
      await shown(owner, `h2:text-is("${tabs[name.toLowerCase()][0]}")`).first().waitFor()
      assert.match(owner.url(), /range=90/)
      const links = await owner.locator('a[href*="/analytics/export"]').filter({ visible: true })
        .evaluateAll(all => all.map(link => link.href))
      assert.deepEqual(links.map(link => new URL(link).searchParams.get('table')), tables)
      for (const link of links) {
        assert.equal(new URL(link).searchParams.get('range'), '90', link)
        assert.equal((await owner.request.get(link)).status(), 200, link)
      }
    }
  })

  await t.test('an Admin gets three tabs, and Revenue is not there', async () => {
    await open(admin, at, desktop)
    await shown(admin, '.analytics-metrics').first().waitFor()
    const views = admin.getByRole('navigation', { name: 'Analytics views' }).filter({ visible: true })
    assert.deepEqual(await views.getByRole('link').allTextContents(), ['Overview', 'Courses', 'Quizzes'])
    const reply = await admin.request.get(new URL(at + '?tab=revenue', admin.url()).href)
    assert.equal(reply.status(), 404)
  })
})

test('courses list: 20 at a time, state and search in the address', { timeout: 120000 }, async t => {
  const { owner, admin, open, undo } = await start(t)
  const at = '/dashboard/courses'
  const word = 'Listing ' + Date.now()
  const ids = await check(db.from('courses').insert(Array.from({ length: 23 }, (_, i) => ({
    title: word + ' ' + String(i + 1).padStart(2, '0'), status: i < 21 ? 'draft' : i === 21 ? 'archived' : 'unpublished',
  }))).select('id'))
  undo.push(() => check(db.from('courses').delete().in('id', ids.map(row => row.id))))
  const names = async page => {
    await shown(page, '.studio-list li').first().waitFor()
    return shown(page, '.studio-list a').allTextContents()
  }
  const find = '?search=' + encodeURIComponent(word)

  await t.test('the search reads every course, and the pages are 20 long', async () => {
    for (const page of [owner, admin]) for (const size of sizes) {
      await open(page, at + find, size)
      assert.equal((await names(page)).length, 20)
      await says(page, '23 courses · showing 1 to 20')
      await noSideways(page, 'courses list')
    }
    await open(owner, at + find + '&page=2', desktop)
    assert.deepEqual(await names(owner), [21, 22, 23].map(n => word + ' ' + n))
    await says(owner, '23 courses · showing 21 to 23')
    await open(owner, at + find + '&page=9', desktop)
    await says(owner, 'There are no courses on this page.')
  })

  await t.test('a state filter keeps the search, and the rare states are under More', async () => {
    await open(owner, at + find, phone)
    const states = shown(owner, 'nav[aria-label="Course state"]')
    assert.equal(await states.getByRole('link', { name: 'Archived' }).filter({ visible: true }).count(), 0)
    await states.getByRole('link', { name: 'Draft', exact: true }).click()
    await owner.waitForURL(url => url.searchParams.get('state') === 'draft' && url.searchParams.get('search') === word)
    await says(owner, '21 courses · showing 1 to 20')
    await states.getByText('More', { exact: true }).click()
    await states.getByRole('link', { name: 'Archived', exact: true }).click()
    await owner.waitForURL(url => url.searchParams.get('state') === 'archived')
    await says(owner, '1 course')
    assert.deepEqual(await names(owner), [word + ' 22'])
    await states.locator('[aria-current=page]').and(owner.getByRole('link', { name: 'Archived' })).waitFor()
  })

  await t.test('a search that finds nothing says so, with one way back', async () => {
    await open(admin, at + '?search=zzzz-nothing', phone)
    await says(admin, 'No course has “zzzz-nothing” in its title.')
    await shown(admin, '.workspace-empty').getByRole('link', { name: 'Clear search' }).click()
    await admin.waitForURL(url => !url.search)
    await names(admin)
  })

  await t.test('the price shows only to the Super Admin', async () => {
    await open(owner, at + find, desktop)
    assert.match(await shown(owner, '.studio-list .hint').first().textContent(), /^0 learners · 0 lessons · No price · Edited /)
    await open(admin, at + find, desktop)
    assert.match(await shown(admin, '.studio-list .hint').first().textContent(), /^0 learners · 0 lessons · Edited /)
  })
})

test('small fixes: search rows, coupon reasons, dark rows, header name', { timeout: 120000 }, async t => {
  const { app, browser, owner, admin, open, undo } = await start(t)

  await t.test('search rows say the state in words and tell courses with one name apart', async () => {
    const title = 'Same name ' + Date.now()
    await makeCourse(undo, { title, status: 'draft', category: 'Platform' })
    await makeCourse(undo, { title, status: 'published', category: 'Automation' })
    await open(admin, '/dashboard/search?search=' + encodeURIComponent(title), phone)
    const rows = shown(admin, '.dashboard-list li')
    await rows.nth(1).waitFor()
    const notes = await rows.locator('p').allTextContents()
    assert.equal(new Set(notes).size, 2)
    for (const [state, category] of [['Draft', 'Platform'], ['Published', 'Automation']])
      assert.ok(notes.some(note => note.startsWith(`${state} · ${category} · 0 learners · 0 lessons · Edited `)), notes.join(' | '))
  })

  await t.test('dark rows have no box with text against its edge', async () => {
    await owner.emulateMedia({ colorScheme: 'dark' })
    for (const path of ['/dashboard/commerce', '/dashboard/paths']) {
      await open(owner, path, desktop)
      const row = shown(owner, '.dashboard-list li').first()
      await row.waitFor()
      assert.equal(await row.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', path)
    }
    // How far inside its row the first visible text starts, for every row on the page.
    const insets = rows => rows.evaluateAll(all => all.map(row => {
      const lefts = []
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode
        if (!node.data.trim() || !node.parentElement.checkVisibility({ visibilityProperty: true })) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const box of range.getClientRects()) if (box.width > 1) lefts.push(box.left)
      }
      return Math.min(...lefts) - row.getBoundingClientRect().left
    }))
    const inside = async (selector, where) => {
      const rows = shown(owner, selector)
      await rows.first().waitFor()
      const found = await insets(rows)
      assert.ok(found.every(space => Number.isFinite(space) && space >= 8), where + ': ' + found.join(', '))
    }
    const learner = (await check(db.auth.admin.listUsers({ perPage: 1000 }))).users.find(one => one.email === 'learner@worxana.test').id
    for (const size of sizes) for (const tab of ['courses', 'activity', 'account']) {
      await open(owner, '/dashboard/learners/' + learner + '?tab=' + tab, size)
      await inside('.learner-rows > li', `learner ${tab} at ${size.width}`)
    }
    await open(owner, '/dashboard/access?view=log', phone)
    await inside('ul.audit-list > li', 'audit log on a phone')
    await owner.emulateMedia({ colorScheme: 'light' })
  })

  await t.test('a refused coupon keeps what was typed, with the reason next to the field', async () => {
    const code = 'TEST' + Date.now()
    undo.push(() => check(db.from('checkout_coupons').delete().eq('code', code)))
    for (const size of sizes) {
      await open(owner, '/dashboard/commerce?view=create', size)
      const field = name => shown(owner, `[name="${name}"]`)
      await field('code').fill(code)
      await field('value').fill('150')
      await field('until').fill('2030-01-01T10:00')
      await field('reason').fill('Checked by a test')
      const save = shown(owner, 'form').getByRole('button', { name: /save|create/i })
      await save.click()
      const reason = shown(owner, '.field-reason')
      await reason.waitFor()
      assert.equal(await reason.textContent(), 'A percentage cannot be more than 100.')
      assert.equal(await field('value').evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid')), 'true')
      assert.deepEqual([await field('code').inputValue(), await field('reason').inputValue(), await field('until').inputValue()], [code, 'Checked by a test', '2030-01-01T10:00'])
      await field('value').fill('15')
      await field('until').fill('2020-01-01T10:00')
      await save.click()
      await says(owner, 'The end must be after the start.')
      assert.equal(await field('until').evaluate(el => el === document.activeElement), true)
      assert.equal((await check(db.from('checkout_coupons').select('id').eq('code', code))).length, 0)
      await noSideways(owner, 'coupon form')
    }
  })

  await t.test('a new name shows in the header straight away', async () => {
    const email = 'staff-screens-name-' + Date.now() + '@seed.test'
    const { user } = await check(db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: 'Oldname Person' } }))
    undo.push(async () => {
      await check(db.from('learner_notifications').delete().eq('learner_id', user.id))
      await check(db.from('profiles').delete().eq('id', user.id))
      await check(db.auth.admin.deleteUser(user.id))
    })
    const learner = await signedInPage(browser, app, email)
    await open(learner, '/dashboard/profile', desktop)
    await learner.locator('header').getByText('Oldname').first().waitFor()
    await shown(learner, '[name=fullName]').fill('Newname Person')
    await learner.getByRole('button', { name: 'Save changes' }).filter({ visible: true }).first().click()
    await learner.locator('header').getByText('Newname').first().waitFor()
    assert.equal(await learner.locator('header').getByText('Oldname').filter({ visible: true }).count(), 0)
  })
})
