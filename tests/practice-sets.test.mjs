import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'

// Practice sets share the quiz engine but never touch courses, grades, certificates or notifications.
const db = new PGlite()
const id = number => `00000000-0000-4000-9100-${String(number).padStart(12, '0')}`
const [learner, outsider, admin, owner, course] = [1, 2, 3, 4, 5].map(id)
let sequence = 100
const nextId = () => id(sequence++)

before(async () => {
  await applyLearningMigrations(db)
  for (const [user, email] of [[learner, 'learner'], [outsider, 'outsider'], [admin, 'admin'], [owner, 'owner']]) {
    await db.query('insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)',
      [user, `${email}@example.com`, JSON.stringify({ full_name: email })])
  }
  await db.query("update public.profiles set role='admin' where id=$1", [admin])
  await db.query("update public.profiles set role='super_admin' where id=$1", [owner])
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Practice course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [course])
  await as(owner, () => db.query("select public.grant_course_access($1,'learner@example.com','Practice tests')", [course]))
})

after(() => db.close())

async function as(user, check) {
  await db.exec(user ? 'set role authenticated' : 'set role anon')
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ''])
    return await check()
  } finally {
    await db.exec('reset role')
  }
}

// The rules an Admin picks in the four practice steps. Everything else is fixed for practice.
const rules = {
  kind: 'practice', practice_topic: 'SQL joins', unlimited_attempts: true, attempt_limit: null, cooldown_minutes: 0,
  score_policy: 'highest', result_timing: 'submit', show_score: true, show_question_results: true,
  show_correct_answers: true, show_explanations: true, answer_reveal: 'immediately', instant_retry: false, navigation: 'free',
  shuffle_questions: false, shuffle_choices: false, question_selection: 'all', tab_warning: false, timed: false,
  negative_marking: false, partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true,
}

const choice = (prompt, correct = [1]) => ({ prompt, kind: 'single', choices: ['Right', 'Wrong'], correct })

async function makeSet(title, audience, overrides = {}, questions = [choice('One'), choice('Two'), choice('Three')], publish = true) {
  const settings = { ...rules, ...overrides }
  const columns = Object.keys(settings)
  return as(admin, async () => {
    const { rows: [set] } = await db.query(
      `insert into public.course_quizzes (title,practice_audience,practice_course_id,is_final,${columns.join(',')})
       values ($1,$2,$3,false,${columns.map((_, index) => '$' + (index + 4)).join(',')}) returning id`,
      [title, audience, audience === 'course' ? course : null, ...Object.values(settings)])
    const ids = []
    for (const [index, question] of questions.entries()) {
      const questionId = nextId()
      ids.push(questionId)
      await db.query(`insert into public.quiz_questions (id,quiz_id,prompt,kind,choices,correct_choices,marks,position,explanation)
        values ($1,$2,$3,$4,$5,$6,1,$7,'Because')`, [questionId, set.id, question.prompt, question.kind, question.choices ?? [], question.correct ?? [], index + 1])
    }
    if (publish) await db.query('update public.course_quizzes set published=true where id=$1', [set.id])
    return { set: set.id, questions: ids }
  })
}

const value = (sql, params = []) => db.query(sql, params).then(result => Object.values(result.rows[0] ?? {})[0])
const start = set => value('select public.start_quiz_attempt($1)', [set])
const answer = (sitting, question, choiceIndex) =>
  db.query('select public.save_quiz_answer($1,$2,$3,false)', [sitting, question, JSON.stringify([choiceIndex])])
const submit = sitting => db.query('select public.submit_quiz_attempt($1)', [sitting])

test('a free set needs a topic, rejects text questions and belongs to no course', async () => {
  const { set } = await makeSet('Draft joins', 'free', { practice_topic: null },
    [choice('Pick one'), { prompt: 'Explain', kind: 'short_text' }], false)
  await as(admin, async () => {
    await assert.rejects(db.query('update public.course_quizzes set published=true where id=$1', [set]),
      error => error.code === '22023' && /Topic/.test(error.message))
    const problems = await value('select public.quiz_question_problems(q) from public.course_quizzes q where id=$1', [set])
    assert.ok(problems.some(problem => /text questions/.test(problem)))
    await db.query('update public.course_quizzes set is_final=true where id=$1', [set])
    await assert.rejects(db.query('update public.course_quizzes set course_id=$2 where id=$1', [set, course]), /another course/)
    await assert.rejects(db.query("update public.course_quizzes set practice_audience='course' where id=$1", [set]), /practice_set_shape/)
  })
  const row = (await db.query('select course_id, practice_course_id, is_final from public.course_quizzes where id=$1', [set])).rows[0]
  assert.deepEqual(row, { course_id: null, practice_course_id: null, is_final: false })
  await assert.rejects(as(admin, () => db.query(`insert into public.course_quizzes (course_id,title,kind,practice_audience)
    values ($1,'Mixed','practice','free')`, [course])), /practice_set_shape/)
})

test('any signed-in learner practises a free set, as often as they like, with no grade, notice or certificate', async () => {
  const { set, questions } = await makeSet('Free joins', 'free')
  const publicList = await as(null, () => db.query('select * from public.public_practice_sets()'))
  assert.deepEqual(publicList.rows.find(row => row.id === set), { id: set, title: 'Free joins', topic: 'SQL joins', question_count: 3 })
  await as(outsider, async () => {
    const sets = await value('select public.learner_practice_sets()')
    const mine = sets.find(item => item.id === set)
    assert.equal(mine.state, 'ready')
    assert.equal(mine.audience, 'free')
    assert.equal(mine.rounds, 0)
    for (let round = 0; round < 4; round++) {
      const sitting = await start(set)
      await answer(sitting, questions[0], 1)
      await answer(sitting, questions[1], round === 3 ? 1 : 2)
      await submit(sitting)
    }
    const after = (await value('select public.learner_practice_sets()')).find(item => item.id === set)
    assert.equal(after.rounds, 4)
    assert.equal(Number(after.best_percent), 66.67)
    assert.equal(after.state, 'ready')
  })
  const attempts = (await db.query('select course_id, passed from public.quiz_attempts where quiz_id=$1', [set])).rows
  assert.equal(attempts.length, 4)
  assert.ok(attempts.every(row => row.course_id === null && row.passed === null))
  assert.equal(await value('select count(*)::int from public.learner_notifications where learner_id=$1 and kind=$2', [outsider, 'assessment']), 0)
  assert.equal(await value('select count(*)::int from public.course_certificates where learner_id=$1', [outsider]), 0)
})

test('a course-only set opens only for learners with access and stays out of the course', async () => {
  const { set } = await makeSet('Course joins', 'course')
  await as(outsider, async () => {
    assert.ok(!(await value('select public.learner_practice_sets()')).some(item => item.id === set))
    await assert.rejects(start(set), error => error.code === '42501' || /not available/.test(error.message))
  })
  await as(learner, async () => {
    const mine = (await value('select public.learner_practice_sets()')).find(item => item.id === set)
    assert.equal(mine.course_title, 'Practice course')
    assert.ok(!(await value('select public.learner_course_quizzes($1)', [course])).some(item => item.id === set))
  })
  assert.equal(await value('select count(*)::int from public.course_quizzes where course_id=$1 and practice_audience is not null', [course]), 0)
  assert.ok(!(await as(null, () => db.query('select id from public.public_practice_sets()'))).rows.some(row => row.id === set))
})

test('"Practise the ones I missed" starts a round of only the missed questions', async () => {
  const { set, questions } = await makeSet('Missed joins', 'free', { show_correct_answers: false })
  await as(learner, async () => {
    const first = await start(set)
    await answer(first, questions[0], 1)
    await answer(first, questions[1], 2)
    await submit(first)
    const round = await value('select public.learner_practice_round($1)', [first])
    assert.equal(round.correct_count, 1)
    assert.deepEqual(round.questions.map(item => item.correct), [true, false, false])
    assert.ok(round.questions.every(item => item.correct_choices === undefined && item.explanation === 'Because'))
    assert.ok(Number.isInteger(round.seconds))
    const retry = await value('select public.start_practice_round($1,$2)', [set, first])
    const attempt = await value('select public.read_quiz_attempt($1)', [retry])
    assert.deepEqual(attempt.questions.map(item => item.id), [questions[1], questions[2]])
    await answer(retry, questions[1], 1)
    await answer(retry, questions[2], 1)
    await submit(retry)
    await assert.rejects(db.query('select public.start_practice_round($1,$2)', [set, retry]), /no missed questions/)
  })
  const first = await value('select id from public.quiz_attempts where quiz_id=$1 and learner_id=$2 order by submitted_at limit 1', [set, learner])
  await as(outsider, async () => {
    await assert.rejects(db.query('select public.start_practice_round($1,$2)', [set, first]), /no missed questions/)
    assert.equal(await value('select public.learner_practice_round($1)', [first]), null)
  })
})

test('a limited set stops after the attempts the Admin allowed', async () => {
  const { set, questions } = await makeSet('Two tries', 'free', { unlimited_attempts: false, attempt_limit: 2, result_timing: 'instant' })
  await as(learner, async () => {
    for (let round = 0; round < 2; round++) {
      const sitting = await start(set)
      await answer(sitting, questions[0], 1)
      await submit(sitting)
    }
    assert.equal((await value('select public.learner_practice_sets()')).find(item => item.id === set).state, 'no_attempts')
    await assert.rejects(start(set), /Attempt limit reached/)
  })
})

test('staff see every set with its use; learners and visitors see no staff data', async () => {
  const sets = await as(admin, () => value('select public.staff_practice_sets()'))
  const free = sets.find(item => item.title === 'Free joins')
  assert.equal(free.attempts, 4)
  assert.equal(free.questions, 3)
  assert.equal(free.audience, 'free')
  assert.equal(sets.find(item => item.title === 'Course joins').course_title, 'Practice course')
  assert.deepEqual(await as(learner, () => value('select public.staff_practice_sets()')), [])
  await assert.rejects(as(null, () => db.query('select public.staff_practice_sets()')), /permission denied/)
  await assert.rejects(as(null, () => db.query('select public.learner_practice_sets()')), /permission denied/)
})

test('imports into a free set only accept pictures stored under practice/', async () => {
  const { set } = await makeSet('Import joins', 'free', {}, [], false)
  const request = nextId()
  const good = `practice/${set}/${admin}/${request}/1.webp`
  const wrong = `${course}/${set}/${admin}/${request}/2.webp`
  await db.query("insert into storage.buckets (id,name,public) values ('quiz-media','quiz-media',false) on conflict do nothing")
  await db.query("insert into storage.objects (bucket_id,name) values ('quiz-media',$1),('quiz-media',$2)", [good, wrong])
  const question = image => ({ prompt: 'Pick', choices: ['A', 'B'], correct_choices: [1], marks: 1, image_path: image })
  await as(admin, async () => {
    await assert.rejects(db.query('select public.append_quiz_import($1,$2,$3,$4)',
      [set, request, 'paper.docx', JSON.stringify([question(wrong)])]), /Check question 1/)
    assert.equal(await value('select public.append_quiz_import($1,$2,$3,$4)',
      [set, request, 'paper.docx', JSON.stringify([question(good)])]), 1)
  })
  assert.equal(await value('select course_id from public.quiz_questions where quiz_id=$1', [set]), null)
})

test('feedback after each question answers Check at once; feedback at the end waits for the round', async () => {
  const instant = await makeSet('Instant joins', 'free', { result_timing: 'instant', navigation: 'forward' })
  const atEnd = await makeSet('End joins', 'free', { result_timing: 'submit' })
  await as(learner, async () => {
    const sitting = await start(instant.set)
    const checked = await value('select public.save_quiz_answer($1,$2,$3,false)', [sitting, instant.questions[0], JSON.stringify([2])])
    assert.equal(checked.feedback.correct, false)
    assert.deepEqual(checked.feedback.correct_choices, [1])
    assert.equal(checked.feedback.explanation, 'Because')
    const later = await start(atEnd.set)
    const saved = await value('select public.save_quiz_answer($1,$2,$3,false)', [later, atEnd.questions[0], JSON.stringify([2])])
    assert.equal(saved.feedback ?? null, null)
  })
  await as(admin, () => db.query("update public.course_quizzes set published=false where id=$1", [instant.set]))
  await as(admin, () => assert.rejects(db.query("update public.course_quizzes set practice_audience=null, published=true where id=$1", [instant.set]),
    error => /Who can use it/.test(error.message)))
})
