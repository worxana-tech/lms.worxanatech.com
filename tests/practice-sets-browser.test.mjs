import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

// Local Supabase only: an Admin builds a free practice set in the wizard, a learner with no
// enrolment practises it with feedback after each question, then retries only the missed question.
const url = 'http://127.0.0.1:54321'
const output = 'output/stage2/practice'
const check = async query => {
  const { error, data } = await query
  if (error) throw Error('Local fixture query failed: ' + error.code + ' ' + error.message)
  return data
}

async function session(context, app, email, db) {
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await check(db.auth.admin.generateLink({ email, type: 'magiclink' }))
  const { session } = await check(client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' }))
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  const chunks = value.match(/.{1,3000}/g)
  await context.addCookies(chunks.map((value, i) => ({
    url: app, name: 'sb-127-auth-token' + (chunks.length > 1 ? '.' + i : ''), value, httpOnly: true,
  })))
}

async function snap(page, name, selector) {
  if (!process.env.PRACTICE_SCREENSHOTS) return
  await mkdir(output, { recursive: true })
  for (const width of [1280, 375])
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: width === 1280 ? 609 : 812 })
      await page.evaluate(({ theme, selector }) => {
        document.documentElement.dataset.theme = theme
        if (selector) document.querySelector(selector)?.scrollIntoView({ block: 'start' })
        else window.scrollTo(0, 0)
      }, { theme, selector })
      await page.waitForTimeout(220)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' has overflow at ' + width)
      await page.screenshot({ path: output + '/' + name + '-' + width + '-' + theme + '.png', animations: 'disabled' })
    }
  await page.setViewportSize({ width: 1280, height: 609 })
}

test('practice sets: wizard, builder, free and course-only access, feedback and retrying missed questions', { timeout: 240000 }, async t => {
  assert.ok(process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE && process.env.SUPABASE_PUBLISHABLE_KEY,
    'Use only a loopback Supabase stack with local fixture keys.')
  const db = createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const admin = await check(db.from('profiles').select('id').eq('role', 'admin').limit(1).single())
  const { data: users } = await db.auth.admin.listUsers({ perPage: 200 })
  const enrolled = new Set((await check(db.from('course_enrolments').select('learner_id').is('revoked_at', null))).map(row => row.learner_id))
  const learners = await check(db.from('profiles').select('id').eq('role', 'learner').is('deactivated_at', null))
  const outsider = users.users.find(user => learners.some(row => row.id === user.id) && !enrolled.has(user.id))
  const insider = users.users.find(user => enrolled.has(user.id))
  assert.ok(outsider && insider, 'Needs one learner without enrolments and one with.')
  const course = (await check(db.from('course_enrolments').select('course_id,courses!inner(status)').eq('learner_id', insider.id)
    .is('revoked_at', null).eq('courses.status', 'published').limit(1).single())).course_id
  const started = new Date().toISOString()
  const title = 'Joins warm-up ' + Date.now()
  const courseTitle = 'Course-only joins ' + Date.now()
  t.after(async () => {
    const sets = await db.from('course_quizzes').select('id').in('title', [title, courseTitle])
    const ids = (sets.data ?? []).map(row => row.id)
    if (!ids.length) return
    await check(db.from('course_quizzes').update({ published: false }).in('id', ids))
    await db.from('quiz_attempt_grants').delete().in('quiz_id', ids)
    await db.from('quiz_attempts').delete().in('quiz_id', ids)
    await db.from('timed_quiz_sittings').delete().in('quiz_id', ids)
    await db.from('quiz_questions').delete().in('quiz_id', ids)
    await check(db.from('course_quizzes').delete().in('id', ids))
  })
  // A course-only set made directly, to check who sees it.
  const courseSet = (await check(db.from('course_quizzes').insert({
    title: courseTitle, kind: 'practice', is_final: false, practice_audience: 'course', practice_course_id: course,
    practice_topic: 'Course topic', unlimited_attempts: true, cooldown_minutes: 0, score_policy: 'highest', result_timing: 'submit',
    show_score: true, show_question_results: true, show_correct_answers: true, show_explanations: true, answer_reveal: 'immediately',
    navigation: 'free', shuffle_questions: false, shuffle_choices: false, question_selection: 'all', tab_warning: false, timed: false,
    partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true,
  }).select('id').single())).id
  await check(db.from('quiz_questions').insert({ quiz_id: courseSet, prompt: 'Course question', kind: 'single', choices: ['Yes', 'No'], correct_choices: [1], marks: 1, position: 1 }))
  await check(db.from('course_quizzes').update({ published: true }).eq('id', courseSet))

  const apps = []
  const app = await startNextFixture({ SUPABASE_URL: url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
  const browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  let page
  t.after(async () => {
    if (!t.passed && page && !page.isClosed()) {
      await mkdir(output, { recursive: true })
      await page.screenshot({ path: output + '/failure.png' }).catch(() => {})
      console.log('Failed at', page.url(), (await page.locator('main').innerText().catch(() => '')).slice(0, 600))
    }
    await browser.close()
    await stopNextFixtures(apps)
  })
  const staff = await browser.newContext({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
  page = await staff.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => console.log('Browser error', error.name, error.message.slice(0, 160)))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const choose = async (group, option) => {
    const radio = page.getByRole('group', { name: group }).getByRole('radio', { name: option, exact: true })
    await radio.locator('xpath=following-sibling::span[1]').click()
    assert.ok(await radio.isChecked(), group + ' should be ' + option)
  }
  // At 1280 x 609, scrolled to the bottom, the sticky Back / Next bar must sit below the step's last row,
  // and every Edit link on the review step must clear the bar once it has keyboard focus.
  const barClear = async step => {
    await page.setViewportSize({ width: 1280, height: 609 })
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(200)
    const result = await page.evaluate(() => {
      const form = [...document.querySelectorAll('form.wizard')].find(el => el.getClientRects().length)
      const barTop = form.querySelector('.wizard-bar').getBoundingClientRect().top
      const rows = [...form.querySelectorAll('.wizard-body *')].filter(el => el.getClientRects().length && !el.children.length)
      const last = Math.max(...rows.map(el => el.getBoundingClientRect().bottom))
      const hidden = []
      for (const edit of form.querySelectorAll('.setup-summary .text-action')) {
        edit.focus()
        const box = edit.getBoundingClientRect()
        if (box.bottom > form.querySelector('.wizard-bar').getBoundingClientRect().top) hidden.push(edit.getAttribute('aria-label'))
      }
      return { last, barTop, hidden }
    })
    assert.ok(result.last <= result.barTop + 0.5, `${step}: the last row (bottom ${result.last}) clears the bar (top ${result.barTop})`)
    assert.deepEqual(result.hidden, [], step + ': no Edit link sits under the bar')
    await page.evaluate(() => window.scrollTo(0, 0))
  }
  const { data: { user: adminUser } } = await db.auth.admin.getUserById(admin.id)
  await session(staff, app, adminUser.email, db)

  // Before any free set exists, a learner with no course sees the empty state, with a way to the free case studies.
  const emptyContext = await browser.newContext({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
  const empty = await emptyContext.newPage()
  await session(emptyContext, app, outsider.email, db)
  await empty.goto(app + '/dashboard/practice')
  await empty.getByText('No practice sets are open for you yet.').filter({ visible: true }).first().waitFor()
  const caseLink = empty.getByRole('link', { name: 'Try a free case study', exact: true }).filter({ visible: true }).first()
  assert.equal(await caseLink.getAttribute('href'), '/practice', 'the empty state links to the free case studies')
  assert.ok(await empty.getByRole('link', { name: 'Go to my courses', exact: true }).filter({ visible: true }).first().isVisible())
  await snap(empty, 'learner-empty')
  await emptyContext.close()

  // Staff list and the four-step wizard.
  await page.goto(app + '/dashboard/practice')
  await page.getByRole('heading', { name: 'Practice', level: 1 }).filter({ visible: true }).first().waitFor()
  await page.getByRole('link', { name: 'Create practice set' }).click()
  await page.getByRole('heading', { name: 'Create a practice set' }).filter({ visible: true }).first().waitFor()
  await page.getByLabel('Practice set title', { exact: true }).fill(title)
  await page.getByLabel('Topic', { exact: true }).fill('SQL joins')
  await page.getByLabel('Description for learners', { exact: true }).fill('Warm up before the joins lesson.')
  await barClear('Basics')
  await button('Next').click()
  await page.getByRole('group', { name: 'Who can practise' }).filter({ visible: true }).first().waitFor()
  await page.waitForURL(/\/dashboard\/practice\/[0-9a-f-]{36}\?resume=1/)
  const set = page.url().match(/practice\/([0-9a-f-]{36})/)[1]
  await barClear('Who can use it')
  await snap(page, 'wizard-audience', '.wizard-fields')
  await choose('Who can practise', 'Free for all signed-in learners')
  await button('Next').click()
  await page.getByRole('group', { name: 'Feedback' }).filter({ visible: true }).first().waitFor()
  await choose('Feedback', 'After each question')
  await choose('Show correct answers and explanations', 'Yes')
  await choose('Time limit for each round', 'None')
  await choose('Questions per round', 'All questions')
  await choose('Rounds allowed', 'Unlimited')
  await barClear('Practice rules')
  await snap(page, 'wizard-rules', '.wizard-fields')
  await button('Next').click()
  await page.getByText('To publish, finish:').filter({ visible: true }).first().waitFor()
  await barClear('Review and publish')
  const saved = await check(db.from('course_quizzes').select('*').eq('id', set).single())
  assert.equal(saved.course_id, null)
  assert.equal(saved.practice_audience, 'free')
  assert.equal(saved.unlimited_attempts, true)
  assert.equal(saved.result_timing, 'instant')
  assert.equal(saved.navigation, 'forward')
  assert.equal(saved.published, false)

  // Questions in the shared builder. Text questions are not offered for practice.
  await page.goto(app + '/dashboard/practice/' + set + '?view=questions')
  await page.getByText('All changes saved', { exact: true }).filter({ visible: true }).first().filter({ visible: true }).first().waitFor()
  await page.waitForTimeout(350)
  await button('+ Add new').click()
  assert.equal(await button('Text').count(), 0)
  await button('Choice').click()
  const card = name => page.locator('.card-open [name="' + name + '"]')
  for (const [prompt, right, wrong, index] of [['Which join keeps every row from the left table?', 'LEFT JOIN', 'INNER JOIN', 1],
    ['Which join returns only matching rows?', 'INNER JOIN', 'CROSS JOIN', 2]]) {
    if (index === 2) {
      await button('+ Add new').click()
      await button('Choice').click()
    }
    await card('prompt').fill(prompt)
    await page.getByLabel('Choice 1', { exact: true }).fill(right)
    await page.getByLabel('Choice 2', { exact: true }).fill(wrong)
    await button('Correct answer 1').click()
    await card('marks').fill('1')
    await card('explanation').fill(right + ' is the answer.')
    await page.getByText('All changes saved', { exact: true }).filter({ visible: true }).first().filter({ visible: true }).first().waitFor()
  }
  await page.waitForTimeout(1200)
  assert.equal((await check(db.from('quiz_questions').select('id').eq('quiz_id', set).eq('active', true))).length, 2)

  // Publish from the review step.
  await page.goto(app + '/dashboard/practice/' + set)
  await button('Publish').click()
  await page.waitForURL(/status=published/)
  await page.getByText('Practice set published.').filter({ visible: true }).first().waitFor()
  await page.goto(app + '/dashboard/practice')
  const row = page.locator('.practice-admin-list li', { hasText: title }).filter({ visible: true })
  await row.getByText('Published', { exact: true }).waitFor()
  await row.getByText('Free', { exact: true }).waitFor()
  await snap(page, 'staff-list')

  // A learner without any enrolment sees the free set but not the course-only one.
  const learnerContext = await browser.newContext({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
  const learner = await learnerContext.newPage()
  learner.setDefaultTimeout(15000)
  learner.on('pageerror', error => console.log('Learner browser error', error.name, error.message.slice(0, 160)))
  await session(learnerContext, app, outsider.email, db)
  await learner.goto(app + '/dashboard/practice')
  const tile = learner.locator('.practice-card', { hasText: title }).filter({ visible: true })
  await tile.waitFor()
  assert.equal(await learner.locator('.practice-card', { hasText: courseTitle }).count(), 0)
  await learner.goto(app + '/dashboard/practice/' + courseSet)
  await learner.getByRole('heading', { name: 'This page isn’t here.' }).filter({ visible: true }).first().waitFor()
  await learner.goto(app + '/dashboard/practice')
  await learner.getByRole('navigation', { name: 'Filter by topic' }).or(learner.locator('.practice-grid')).first().filter({ visible: true }).first().waitFor()
  await snap(learner, 'learner-list')
  const pick = async text => {
    await learner.locator('.quiz-stepper[data-enhanced]').waitFor()
    await learner.locator('.quiz-card:not([hidden]) .quiz-choice:not([data-wrong])', { hasText: text }).first().click()
  }
  await learner.locator('.practice-card', { hasText: title }).getByRole('button', { name: 'Start' }).click()
  await learner.getByRole('button', { name: 'Check answer' }).filter({ visible: true }).first().waitFor()
  assert.ok(await learner.locator('.forms-metadata').filter({ visible: true }).first().getByText('2 points', { exact: true }).isVisible(),
    'a 2-point round says "2 points"')
  // Question 1: wrong answer, Check, red feedback with the correct answer and explanation, then Next.
  await pick('INNER JOIN')
  await learner.getByRole('button', { name: 'Check answer' }).click()
  await learner.getByText('Not quite').filter({ visible: true }).first().waitFor()
  await learner.getByText('Correct answer: LEFT JOIN').filter({ visible: true }).first().waitFor()
  await learner.getByText('LEFT JOIN is the answer.').filter({ visible: true }).first().waitFor()
  await snap(learner, 'after-check', '.quiz-feedback')
  await learner.getByRole('button', { name: 'Next question' }).click()
  await learner.getByText('Which join returns only matching rows?').filter({ visible: true }).first().waitFor()
  await pick('INNER JOIN')
  await learner.getByRole('button', { name: 'Check answer' }).click()
  await learner.getByText('Correct', { exact: true }).filter({ visible: true }).first().waitFor()
  await learner.getByRole('button', { name: 'Submit answers' }).click()
  await learner.getByRole('heading', { name: 'Round finished' }).filter({ visible: true }).first().waitFor()
  await learner.getByText('1 of 2').filter({ visible: true }).first().waitFor()
  await learner.getByRole('heading', { name: 'Missed questions (1)' }).filter({ visible: true }).first().waitFor()
  await snap(learner, 'end-of-round')
  // A round of only the missed question.
  await learner.getByRole('button', { name: 'Practise the ones I missed' }).click()
  await learner.getByRole('button', { name: 'Check answer' }).filter({ visible: true }).first().waitFor()
  assert.equal(await learner.locator('.quiz-card').count(), 1)
  const banner = await learner.locator('.forms-metadata').filter({ visible: true }).first().innerText()
  assert.match(banner, /(^|\n)1 point(\n|$)/, 'a 1-point round says "1 point"')
  assert.doesNotMatch(banner, /1 points/)
  await pick('LEFT JOIN')
  await learner.getByRole('button', { name: 'Check answer' }).click()
  await learner.getByText('Correct', { exact: true }).filter({ visible: true }).first().waitFor()
  await learner.getByRole('button', { name: 'Submit answers' }).click()
  await learner.getByRole('heading', { name: 'You got every question right' }).filter({ visible: true }).first().waitFor()
  const attempts = await check(db.from('quiz_attempts').select('course_id,passed,percent').eq('quiz_id', set).eq('learner_id', outsider.id))
  assert.equal(attempts.length, 2)
  assert.ok(attempts.every(attempt => attempt.course_id === null && attempt.passed === null))
  assert.equal((await check(db.from('learner_notifications').select('id').eq('learner_id', outsider.id).eq('kind', 'assessment')
    .gte('created_at', started))).length, 0)

  // The enrolled learner sees the course-only set with its course name.
  const insiderContext = await browser.newContext({ viewport: { width: 1280, height: 609 } })
  const insiderPage = await insiderContext.newPage()
  await session(insiderContext, app, insider.email, db)
  await insiderPage.goto(app + '/dashboard/practice')
  await insiderPage.locator('.practice-card', { hasText: courseTitle }).waitFor()

  // Guests see the free set on the public page with "Sign in to practise", and the case studies stay.
  const guest = await browser.newPage({ viewport: { width: 1280, height: 609 } })
  await guest.goto(app + '/practice')
  const listed = guest.locator('.practice-public-list li', { hasText: title })
  await listed.getByRole('link', { name: 'Sign in to practise' }).waitFor()
  assert.equal(await guest.locator('.practice-public-list li', { hasText: courseTitle }).count(), 0)
  assert.equal(await guest.locator('.case-card').count(), 3)
  await snap(guest, 'public-practice')

  // Rounds tab on a phone: cards, emails on one line (never split mid-word), no sideways scroll.
  await page.goto(app + '/dashboard/practice/' + set + '?view=results')
  await page.getByRole('heading', { name: 'Rounds' }).filter({ visible: true }).first().waitFor()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(200)
  const rounds = await page.evaluate(() => {
    const table = [...document.querySelectorAll('.practice-rounds-table')].find(el => el.getClientRects().length)
    const emails = [...table.querySelectorAll('.round-email')].map(el => ({
      text: el.textContent, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
      full: el.title }))
    return { emails, cards: getComputedStyle(table.querySelector('tbody tr')).display, overflow: document.documentElement.scrollWidth > innerWidth }
  })
  assert.equal(rounds.emails.length, 2, 'both rounds are listed')
  for (const email of rounds.emails) {
    assert.equal(email.lines, 1, email.full + ' stays on one line')
    assert.equal(email.text, email.full, 'the full email is in the text and on hover')
  }
  assert.equal(rounds.cards, 'block', 'rounds show as cards on a phone')
  assert.equal(rounds.overflow, false, 'the Rounds tab has no sideways scroll at 375 px')
  await snap(page, 'rounds-tab')
  await page.setViewportSize({ width: 1280, height: 609 })
})
