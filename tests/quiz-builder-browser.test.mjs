import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'

const url = 'http://127.0.0.1:54321'
const output = 'output/stage2/builder'
const check = async query => {
  const { error, data } = await query
  if (error) throw Error('Local fixture query failed: ' + error.code + ' ' + error.message)
  return data
}

async function session(page, app, user, db) {
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { user: account } = await check(db.auth.admin.getUserById(user))
  const link = await check(db.auth.admin.generateLink({ email: account.email, type: 'magiclink' }))
  const { session } = await check(
    client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' })
  )
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')
  const chunks = value.match(/.{1,3000}/g)
  await page
    .context()
    .addCookies(
      chunks.map((value, i) => ({
        url: app,
        name: 'sb-127-auth-token' + (chunks.length > 1 ? '.' + i : ''),
        value,
        httpOnly: true,
      }))
    )
}

async function snap(page, name, selector) {
  if (!process.env.QUIZ_SCREENSHOTS) return
  await mkdir(output, { recursive: true })
  for (const width of [1280, 375])
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: width === 1280 ? 609 : 812 })
      await page.evaluate(
        ({ theme, selector }) => {
          document.documentElement.dataset.theme = theme
          if (selector) document.querySelector(selector)?.scrollIntoView({ block: 'start' })
          else window.scrollTo(0, 0)
        },
        { theme, selector }
      )
      await page.waitForTimeout(220)
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' has overflow at ' + width
      )
      await page.screenshot({ path: output + '/' + name + '-' + width + '-' + theme + '.png', animations: 'disabled' })
    }
  await page.setViewportSize({ width: 1280, height: 609 })
}

test('local quiz authoring, imports, publication and learner review', { timeout: 240000 }, async t => {
  assert.ok(
    process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE && process.env.SUPABASE_PUBLISHABLE_KEY,
    'Use only a loopback Supabase stack with local fixture keys and an enrolled learner.'
  )
  const db = createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const { id: actor } = await check(db.from('profiles').select('id').eq('role', 'admin').limit(1).single())
  const { course_id: course, learner_id: learner } = await check(
    db
      .from('course_enrolments')
      .select('course_id,learner_id,courses!inner(status)')
      .is('revoked_at', null)
      .eq('courses.status', 'published')
      .order('expires_at', { ascending: false })
      .limit(1)
      .single()
  )
  const rules = {
    course_id: course,
    title: 'Shapes and colours',
    kind: 'graded',
    is_final: false,
    position: 9,
    instructions: 'Study the picture and choose the best answer.',
    pass_mode: 'percent',
    pass_percent: 60,
    attempt_limit: 3,
    cooldown_minutes: 0,
    score_policy: 'highest',
    retake_after_pass: true,
    result_timing: 'submit',
    show_score: true,
    show_pass_fail: true,
    show_question_results: true,
    show_correct_answers: true,
    show_explanations: true,
    answer_reveal: 'immediately',
    navigation: 'free',
    shuffle_questions: false,
    shuffle_choices: false,
    question_selection: 'all',
    tab_warning: false,
    timed: true,
    time_limit_minutes: 10,
    availability: 'always',
    negative_marking: false,
    partial_marks: true,
    prerequisite: 'none',
    show_rules: true,
  }
  const draft = async extra =>
    (
      await check(
        db
          .from('course_quizzes')
          .insert({ ...rules, ...extra })
          .select('id')
          .single()
      )
    ).id
  const quiz = await draft({})
  const apps = []
  const app = await startNextFixture(
    { SUPABASE_URL: url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' },
    apps
  )
  const browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  t.after(async () => {
    await browser.close()
    await stopNextFixtures(apps)
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const editor = id => app + '/dashboard/courses/' + course + '/quiz/' + id
  const count = async id => (await check(db.from('quiz_questions').select('id').eq('quiz_id', id))).length
  const saved = async () =>
    page.getByText('All changes saved', { exact: true }).filter({ visible: true }).first().waitFor()
  const add = async type => {
    await button('+ Add new').click()
    await button(type).click()
  }
  const field = name => page.locator('.card-open [name="' + name + '"]')
  const file = 'tests/fixtures/quiz-import/'
  const picker = page.locator('.import-review input[type=file]')
  t.after(async () => {
    if (t.passed || page.isClosed()) return
    console.log(
      'Alerts:',
      (await page.locator('.setup-errors:visible,.field-warning:visible').allTextContents()).join(' ').slice(0, 220)
    )
  })
  page.on('pageerror', e => console.log('Browser error', e.name))
  await session(page, app, actor, db)
  await page.goto(editor(quiz) + '?view=questions')
  await saved()
  await page.waitForTimeout(350)
  await add('Choice')
  await button('1 question needs attention').waitFor()
  await field('prompt').fill('Which is a primary colour?')
  await page.waitForTimeout(1150)
  assert.equal(await count(quiz), 0)
  await snap(page, 'incomplete', '.card-open')
  page.once('dialog', d => d.accept())
  await page.reload()
  await field('prompt').waitFor()
  assert.equal(await field('prompt').inputValue(), 'Which is a primary colour?')
  await page.getByLabel('Choice 1', { exact: true }).fill('Red')
  await page.getByLabel('Choice 2', { exact: true }).fill('Purple')
  await button('Correct answer 1').click()
  await field('marks').fill('2')
  await saved()
  assert.equal(await count(quiz), 1)
  for (const background of ['#9333dd', '#15aaaa']) {
    const buffer = await sharp({ create: { width: 240, height: 60, channels: 3, background } })
      .png()
      .toBuffer()
    await fieldPicture(page).setInputFiles({ name: 'picture.png', mimeType: 'image/png', buffer })
    await page.waitForFunction(() => document.querySelector('.card-open img')?.src.startsWith('data:'))
    await saved()
  }
  await button('Remove picture').click()
  await saved()
  assert.equal(
    (await check(db.from('quiz_questions').select('image_path').eq('quiz_id', quiz).single())).image_path,
    null
  )
  await snap(page, 'open', '.card-open')
  await button('Copy').click()
  await saved()
  await button('Move up').click()
  await saved()
  await button('Move down').click()
  await saved()
  await button('Delete').click()
  await button('Undo').click()
  await saved()
  assert.equal(await count(quiz), 2)
  for (const type of ['True/False', 'Text', 'Number']) {
    await add(type)
    await field('prompt').fill(
      type === 'True/False'
        ? 'A circle has no corners.'
        : type === 'Text'
          ? 'Describe a cube.'
          : 'How many sides has a square?'
    )
    if (type === 'True/False') await button('Correct answer 1').click()
    if (type === 'Text') await field('model_answer').fill('A solid with six square faces.')
    if (type === 'Number') {
      await field('number_answer').fill('4')
      await field('number_tolerance').fill('0')
    }
    await field('marks').fill('1')
    await saved()
  }
  assert.equal(await count(quiz), 5)
  await button('+ Add new').click()
  await page.getByText('5 questions', { exact: true }).waitFor()
  await snap(page, 'closed')
  await button('Preview').click()
  await button('Phone').waitFor()
  await snap(page, 'preview')
  await button('Phone').click()
  assert(await page.locator('[data-phone=true]').evaluate(el => el.clientWidth <= 375))
  await button('Computer').click()
  await button('Back to builder').click()
  await button('Import questions').click()
  await picker.setInputFiles(file + 'heading.pdf')
  const importBar = page.locator('.forms-import-bar')
  await importBar.getByText('enter points per question').click()
  await page.locator('#import-points:focus').fill('2')
  assert(await button('Add 3 questions').isDisabled())
  await importBar.getByText('fix or skip Question 1').click()
  await page.locator('#import-1 textarea:focus').waitFor()
  await page.locator('#import-1').getByRole('button', { name: 'Skip' }).click()
  assert(await button('Add 2 questions').isEnabled())
  assert.equal(await importBar.locator('a').count(), 0)
  await button('Cancel').click()
  await button('Import questions').click()
  await picker.setInputFiles(file + 'scanned.pdf')
  await page.getByText(/This PDF is a scanned image/).waitFor()
  await snap(page, 'scanned')
  await button('Cancel').click()
  for (const suffix of ['docx', 'pdf']) {
    const target = await draft({
      title: 'Recognise shapes',
      navigation: suffix === 'pdf' ? 'forward' : 'free',
      result_timing: suffix === 'pdf' ? 'instant' : 'submit',
      instant_retry: suffix === 'pdf' ? false : null,
    })
    await page.goto(editor(target) + '?view=questions')
    await saved()
    await page.waitForTimeout(350)
    await button('Import questions').click()
    await picker.setInputFiles(file + 'pictures.' + suffix)
    await button('Add 6 questions').waitFor({ timeout: 20000 })
    assert.equal((await check(db.from('quiz_word_imports').select('quiz_id').eq('quiz_id', target))).length, 0)
    assert.equal(await count(target), 0)
    await page.locator('.import-review input[type=number]').fill('2')
    await snap(page, 'import-' + suffix)
    await snap(page, 'pictures-' + suffix, '#import-1')
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    const block = page.locator('#import-1 textarea')
    const original = await block.inputValue()
    await block.fill(original.replace('ANSWER: A', 'ANSWER: Z'))
    assert(await button('Add 6 questions').isDisabled())
    await block.fill(original)
    await page.getByRole('button', { name: 'Skip', exact: true }).last().click()
    assert.equal(await count(target), 0)
    await button('Add 5 questions').click()
    await saved()
    const bank = await check(db.from('quiz_questions').select('*').eq('quiz_id', target).order('position'))
    assert.equal(bank.length, 5)
    assert.equal(
      (await check(db.from('quiz_word_imports').select('file_type').eq('quiz_id', target).single())).file_type,
      suffix
    )
    assert.equal(bank.filter(q => q.image_path).length, suffix === 'pdf' ? 4 : 3)
    if (suffix === 'pdf') {
      await button('Preview').click()
      await button('Next question').click()
      assert.equal(await page.locator('.quiz-card:visible').count(), 1)
      await page.getByText('What colour is the rectangle?', { exact: false }).first().waitFor()
      await button('Back to builder').click()
    }
    await page.goto(editor(target))
    await button('Publish').click()
    await page.waitForURL(/status=published/)
    await exerciseLearner(browser, app, course, target, learner, db, suffix === 'pdf')
  }
  for (const timing of ['release', 'close']) {
    const window =
      timing === 'close' ? { availability: 'window', closes_at: new Date(Date.now() + 3600000).toISOString() } : {}
    const target = await draft({
      title: 'Held results',
      result_timing: timing,
      ...window,
      time_limit_minutes: timing === 'release' ? 5 : 1,
    })
    await check(
      db
        .from('quiz_questions')
        .insert({
          quiz_id: target,
          course_id: course,
          kind: 'single',
          position: 1,
          marks: 2,
          prompt: 'Which shape has four sides?',
          choices: ['Square', 'Circle'],
          correct_choices: [1],
          explanation: 'A square has four sides.',
        })
    )
    await check(db.from('course_quizzes').update({ published: true }).eq('id', target))
    const student = await browser.newPage({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
    student.setDefaultTimeout(10000)
    await session(student, app, learner, db)
    await student.goto(app + '/courses/' + course + '/quiz/' + target)
    await student.getByRole('button', { name: 'Start quiz' }).click()
    await student.getByText(timing === 'release' ? /Five minutes or less/ : /One minute or less/).waitFor()
    await snap(student, 'timer-' + timing)
    await student.locator('.quiz-choice').first().click()
    await student.getByRole('button', { name: 'Submit answers' }).click()
    await student.getByText('Result pending', { exact: true }).waitFor()
    assert.equal(await student.getByText(/You scored|A square has four sides/).count(), 0)
    await snap(student, 'pending-' + timing, '.quiz-history')
    if (timing === 'release') {
      await page.goto(editor(target) + '?view=results')
      await button('Release results now').click()
      await page.waitForURL(/status=released/)
    } else {
      await check(
        db
          .from('course_quizzes')
          .update({ closes_at: new Date(Date.now() - 60000).toISOString() })
          .eq('id', target)
      )
    }
    await student.reload()
    await student
      .getByText(/You scored 2 of 2/)
      .first()
      .waitFor()
    await student.close()
  }
})

function fieldPicture(page) {
  return page.locator('.card-open input[type=file]')
}

async function exerciseLearner(browser, app, course, quiz, learner, db, forward) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 609 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  await session(page, app, learner, db)
  await page.goto(app + '/courses/' + course + '/quiz/' + quiz)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Start quiz').click()
  await page.locator('[role=timer]').waitFor()
  await page.locator('.quiz-card:visible input[type=radio]').first().waitFor({ state: 'attached' })
  await page.waitForFunction(() => !document.querySelector('.timed-quiz-answers').disabled)
  assert.equal(await page.locator('.quiz-card:visible').count(), forward ? 1 : 5)
  await snap(page, forward ? 'forward' : 'learner')
  await button('Enlarge picture for question 1').click()
  await button('Close picture').click()
  if (!forward) {
    await button('Submit answers').click()
    await page.getByRole('link', { name: 'Question 1', exact: true }).click()
  }
  for (let i = 0; i < 5; i++) {
    await page
      .locator('#answer-' + i + ' .quiz-choice')
      .first()
      .click()
    if (forward) {
      await button('Check answer').click()
      if (i < 4) await button('Next question').click()
    }
  }
  await button('Submit answers').click()
  await page
    .getByText(/You scored/)
    .first()
    .waitFor()
  await snap(page, forward ? 'result-instant' : 'result', '.quiz-history')
  await page.close()
}
