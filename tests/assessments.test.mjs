import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'

const db = new PGlite()
const id = number => `00000000-0000-4000-9000-${String(number).padStart(12, '0')}`
const [learner, other, admin, owner, course] = [1, 2, 3, 4, 5].map(id)
let sequence = 100
const nextId = () => id(sequence++)

before(async () => {
  await applyLearningMigrations(db)
  for (const [user, email, name] of [[learner, 'learner', 'Asha Learner'], [other, 'other', 'Ravi Other'], [admin, 'admin', 'Admin'], [owner, 'owner', 'Owner']]) {
    await db.query('insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)',
      [user, `${email}@example.com`, JSON.stringify({ full_name: name })])
  }
  await db.query("update public.profiles set role='admin' where id=$1", [admin])
  await db.query("update public.profiles set role='super_admin' where id=$1", [owner])
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Assessment course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [course])
  await as(owner, async () => {
    await db.query("select public.grant_course_access($1,'learner@example.com','Assessment tests')", [course])
    await db.query("select public.grant_course_access($1,'other@example.com','Assessment tests')", [course])
  })
})

after(() => db.close())

async function as(user, check) {
  await db.exec('set role authenticated')
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user])
    return await check()
  } finally {
    await db.exec('reset role')
  }
}

const rules = {
  kind: 'graded', pass_mode: 'percent', pass_percent: 50, attempt_limit: 3, cooldown_minutes: 0, retake_after_pass: true,
  score_policy: 'highest', result_timing: 'submit', show_score: true, show_pass_fail: true, show_question_results: true,
  show_correct_answers: true, show_explanations: true, answer_reveal: 'immediately', navigation: 'free',
  shuffle_questions: false, shuffle_choices: false, question_selection: 'all', tab_warning: false, timed: false,
  negative_marking: false, partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true,
}

async function makeQuiz(title, overrides = {}, questions = [], { publish = true, final = false } = {}) {
  const settings = { ...rules, ...overrides }
  const columns = Object.keys(settings)
  const { rows: [quiz] } = await db.query(
    `insert into public.course_quizzes (course_id,title,is_final,${columns.join(',')})
     values ($1,$2,$3,${columns.map((_, index) => '$' + (index + 4)).join(',')}) returning id`,
    [course, title, final, ...Object.values(settings)])
  const ids = []
  for (const [index, question] of questions.entries()) {
    const questionId = nextId()
    ids.push(questionId)
    await db.query(`insert into public.quiz_questions (id,quiz_id,prompt,kind,choices,correct_choices,marks,position,explanation,
      number_answer,number_tolerance) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [questionId, quiz.id, question.prompt ?? `Question ${index + 1}`, question.kind ?? 'single', question.choices ?? [],
      question.correct ?? [], question.marks ?? 1, index + 1, question.explanation ?? '', question.number ?? null, question.tolerance ?? 0])
  }
  if (publish) await db.query('update public.course_quizzes set published=true where id=$1', [quiz.id])
  return { quiz: quiz.id, questions: ids }
}

const start = quiz => db.query('select public.start_quiz_attempt($1) as id', [quiz]).then(result => result.rows[0].id)
const read = sitting => db.query('select public.read_quiz_attempt($1) as attempt', [sitting]).then(result => result.rows[0].attempt)
const save = (sitting, question, answer, advance = false) =>
  db.query('select public.save_quiz_answer($1,$2,$3,$4) as result', [sitting, question, JSON.stringify(answer), advance])
    .then(result => result.rows[0].result)
const submit = sitting => db.query('select public.submit_quiz_attempt($1) as id', [sitting])
const results = quiz => db.query('select public.learner_quiz_results($1) as results', [quiz]).then(result => result.rows[0].results)
const state = quiz => db.query('select public.quiz_state($1) as state', [quiz]).then(result => result.rows[0].state)
const choice = (prompt, correct = [1], extra = {}) => ({ prompt, kind: 'single', choices: ['Right', 'Wrong'], correct, ...extra })

test('a course holds several quizzes and staff must choose every rule before publishing', async () => {
  const { quiz } = await makeQuiz('Draft module check', { kind: null, pass_mode: null, pass_percent: null, result_timing: null,
    navigation: null, attempt_limit: null }, [choice('Pick the right one')], { publish: false })
  await as(admin, async () => {
    await assert.rejects(db.query('update public.course_quizzes set published=true where id=$1', [quiz]),
      error => error.code === '22023' && /Quiz type/.test(error.message) && /Attempts allowed/.test(error.message)
        && /When results appear/.test(error.message) && /Moving between questions/.test(error.message))
    const missing = (await db.query('select public.quiz_setup_missing(q) as missing from public.course_quizzes q where id=$1', [quiz])).rows[0].missing
    assert.ok(missing.includes('Quiz type'))
    await db.query(`update public.course_quizzes set kind='graded',pass_mode='marks',pass_marks=1,attempt_limit=1,
      result_timing='submit',navigation='free' where id=$1`, [quiz])
    await db.query('update public.course_quizzes set published=true where id=$1', [quiz])
  })
  await db.query("insert into public.course_quizzes (course_id,title,is_final) values ($1,'Final exam',true)", [course])
  await assert.rejects(db.query("insert into public.course_quizzes (course_id,title,is_final) values ($1,'Second final',true)", [course]))
  await as(learner, async () => {
    const listed = (await db.query('select public.learner_course_quizzes($1) as quizzes', [course])).rows[0].quizzes
    assert.ok(listed.some(item => item.id === quiz && item.state === 'ready' && item.rules.pass_marks === 1))
  })
})

test('instant results lock each answer, reveal the correct choice and explanation when allowed, and score the first answer', async () => {
  const locked = await makeQuiz('Instant locked', { result_timing: 'instant', instant_retry: false },
    [choice('Capital of India', [1], { choices: ['New Delhi', 'Mumbai'], explanation: 'New Delhi is the capital.' })])
  const retry = await makeQuiz('Instant retry', { result_timing: 'instant', instant_retry: true, answer_reveal: 'after_attempts' },
    [choice('Two plus two', [2], { choices: ['3', '4'], explanation: 'Basic arithmetic.' })])
  await as(learner, async () => {
    const sitting = await start(locked.quiz)
    const feedback = (await save(sitting, locked.questions[0], [2])).feedback
    assert.equal(feedback.correct, false)
    assert.deepEqual(feedback.correct_choices, [1])
    assert.equal(feedback.explanation, 'New Delhi is the capital.')
    await assert.rejects(save(sitting, locked.questions[0], [1]), /locked/)
    assert.equal((await read(sitting)).questions[0].locked, true)
    await submit(sitting)
    assert.equal(Number((await results(locked.quiz))[0].score), 0)

    const second = await start(retry.quiz)
    const wrong = (await save(second, retry.questions[0], [1])).feedback
    assert.equal(wrong.correct, false)
    assert.equal(wrong.correct_choices, undefined)
    assert.equal(wrong.explanation, undefined)
    assert.equal((await save(second, retry.questions[0], [2])).feedback.correct, true)
    await submit(second)
    const [attempt] = await results(retry.quiz)
    assert.equal(Number(attempt.score), 0)
    assert.equal(attempt.passed, false)
  })
})

test('forward-only quizzes show one question at a time and refuse changes to earlier answers', async () => {
  const { quiz, questions } = await makeQuiz('Forward only', { navigation: 'forward' },
    [choice('First'), choice('Second'), choice('Third')])
  await as(learner, async () => {
    const sitting = await start(quiz)
    assert.equal((await read(sitting)).questions.length, 1)
    await assert.rejects(save(sitting, questions[1], [1]), /in order/)
    await save(sitting, questions[0], [1], true)
    const attempt = await read(sitting)
    assert.equal(attempt.questions.length, 2)
    assert.equal(attempt.questions[0].locked, true)
    await assert.rejects(save(sitting, questions[0], [2]), /in order/)
    await db.query('select public.advance_quiz_question($1)', [sitting])
    await save(sitting, questions[2], [1])
    await submit(sitting)
    const [result] = await results(quiz)
    assert.equal(result.correct_count, 2)
  })
})

test('random draws pick distinct questions from the bank and shuffled choices are graded by meaning', async () => {
  const bank = Array.from({ length: 6 }, (_, index) => ({ prompt: `Bank ${index}`, kind: 'single',
    choices: ['Alpha', 'Beta', 'Gamma', 'Delta'], correct: [3] }))
  const { quiz } = await makeQuiz('Random bank', { question_selection: 'random', draw_count: 4, shuffle_questions: true,
    shuffle_choices: true, attempt_limit: 2 }, bank)
  await as(learner, async () => {
    const sitting = await start(quiz)
    const attempt = await read(sitting)
    assert.equal(attempt.question_count, 4)
    assert.equal(new Set(attempt.questions.map(item => item.id)).size, 4)
    for (const item of attempt.questions) {
      assert.deepEqual(item.choices.map(entry => entry.value).sort(), [1, 2, 3, 4])
      const gamma = item.choices.find(entry => entry.label === 'Gamma')
      await save(sitting, item.id, [gamma.value])
    }
    await submit(sitting)
    assert.equal(Number((await results(quiz))[0].percent), 100)
  })
  await as(admin, async () => {
    await assert.rejects(db.query('update public.course_quizzes set published=false where id=$1', [quiz]).then(() =>
      db.query('update public.course_quizzes set draw_count=10, published=true where id=$1', [quiz])), /larger than the question bank/)
  })
})

test('marks, partial credit, negative marking, number tolerance and true/false are scored on the server', async () => {
  const { quiz, questions } = await makeQuiz('Marks', { pass_mode: 'marks', pass_marks: 5, partial_marks: true,
    negative_marking: true, negative_ratio: 0.5 }, [
    { prompt: 'Pick the primes', kind: 'multiple', choices: ['2', '3', '4', '5'], correct: [1, 2, 4], marks: 3 },
    { prompt: 'Is the sky green?', kind: 'true_false', correct: [2], marks: 2 },
    { prompt: 'Value of pi to two places', kind: 'number', number: 3.14, tolerance: 0.01, marks: 2 },
    { prompt: 'Pick the even number', kind: 'single', choices: ['1', '2'], correct: [2], marks: 2 },
  ])
  await as(learner, async () => {
    const sitting = await start(quiz)
    await save(sitting, questions[0], [1, 2, 3])
    await save(sitting, questions[1], [2])
    await save(sitting, questions[2], '3.145')
    await save(sitting, questions[3], [1])
    await submit(sitting)
    const [attempt] = await results(quiz)
    assert.equal(Number(attempt.max_score), 9)
    assert.equal(Number(attempt.score), 4)
    assert.equal(attempt.passed, false)
    assert.deepEqual(attempt.questions.map(item => Number(item.earned)), [1, 2, 2, -1])
  })
})

test('text answers wait in the staff marking queue and the pass is decided once marked', async () => {
  const { quiz, questions } = await makeQuiz('Written answer', { pass_percent: 60 }, [
    choice('Warm-up', [1], { marks: 1 }),
    { prompt: 'Explain incident priority', kind: 'short_text', marks: 4 },
  ])
  let sitting
  await as(learner, async () => {
    sitting = await start(quiz)
    await save(sitting, questions[0], [1])
    await save(sitting, questions[1], 'Impact and urgency decide priority.')
    await submit(sitting)
    const [attempt] = await results(quiz)
    assert.equal(attempt.status, 'pending_review')
    assert.equal(attempt.passed, null)
  })
  await as(learner, () => assert.rejects(db.query('select public.grade_quiz_text_answer($1,$2,4,null)', [sitting, questions[1]]), { code: '42501' }))
  await as(admin, async () => {
    const queue = (await db.query('select * from public.staff_grading_queue() where attempt_id=$1', [sitting])).rows
    assert.equal(queue.length, 1)
    assert.equal(queue[0].answer, 'Impact and urgency decide priority.')
    assert.equal(queue[0].learner_name, 'Asha Learner')
    await assert.rejects(db.query('select public.grade_quiz_text_answer($1,$2,9,null)', [sitting, questions[1]]), { code: '22023' })
    await db.query("select public.grade_quiz_text_answer($1,$2,3,'Mention the matrix next time.')", [sitting, questions[1]])
    assert.equal((await db.query('select count(*)::int from public.staff_grading_queue() where attempt_id=$1', [sitting])).rows[0].count, 0)
  })
  await as(learner, async () => {
    const [attempt] = await results(quiz)
    assert.equal(attempt.status, 'graded')
    assert.equal(Number(attempt.score), 4)
    assert.equal(attempt.passed, true)
    assert.equal(attempt.questions[1].feedback, 'Mention the matrix next time.')
  })
})

test('held results stay hidden from learners until staff release them or the quiz closes', async () => {
  const held = await makeQuiz('Held results', { result_timing: 'release' }, [choice('Held')])
  const closing = await makeQuiz('After closing', { result_timing: 'close', availability: 'window',
    closes_at: new Date(Date.now() + 3600000).toISOString() }, [choice('Closing')])
  let heldAttempt, closingAttempt
  await as(learner, async () => {
    heldAttempt = await start(held.quiz)
    await save(heldAttempt, held.questions[0], [1])
    await submit(heldAttempt)
    closingAttempt = await start(closing.quiz)
    await save(closingAttempt, closing.questions[0], [1])
    await submit(closingAttempt)
    const [hidden] = await results(held.quiz)
    assert.equal(hidden.released, false)
    assert.equal(hidden.score, undefined)
    assert.equal((await db.query('select id from public.quiz_attempts where id=$1', [heldAttempt])).rows.length, 0)
    assert.equal((await results(closing.quiz))[0].released, false)
    assert.ok(!(await db.query("select message from public.learner_notifications where message like '%passed%'")).rows
      .some(row => row.message.includes('Held')))
  })
  await as(learner, () => assert.rejects(db.query('select public.release_quiz_results($1)', [held.quiz]), { code: '42501' }))
  await as(admin, () => db.query('select public.release_quiz_results($1)', [held.quiz]))
  await db.query("update public.course_quizzes set closes_at=now()-interval '1 minute' where id=$1", [closing.quiz])
  await as(learner, async () => {
    const [shown] = await results(held.quiz)
    assert.equal(shown.released, true)
    assert.equal(shown.passed, true)
    assert.equal((await db.query('select id from public.quiz_attempts where id=$1', [heldAttempt])).rows.length, 1)
    assert.equal((await results(closing.quiz))[0].released, true)
    assert.ok((await db.query("select 1 from public.learner_notifications where learner_id=$1 and message like 'Results for \"Held results\"%'", [learner])).rows.length)
  })
})

test('correct answers appear only after passing or after the last attempt when staff choose so', async () => {
  const afterPass = await makeQuiz('Reveal after pass', { answer_reveal: 'after_pass', pass_percent: 100 },
    [choice('Reveal one', [1], { explanation: 'Because.' })])
  const afterAll = await makeQuiz('Reveal after attempts', { answer_reveal: 'after_attempts', attempt_limit: 2 },
    [choice('Reveal two', [1])])
  await as(learner, async () => {
    const first = await start(afterPass.quiz)
    await save(first, afterPass.questions[0], [2])
    await submit(first)
    assert.equal((await results(afterPass.quiz))[0].questions[0].correct_choices, undefined)
    const second = await start(afterPass.quiz)
    await save(second, afterPass.questions[0], [1])
    await submit(second)
    const passed = await results(afterPass.quiz)
    assert.deepEqual(passed[0].questions[0].correct_choices, [1])
    assert.equal(passed[0].questions[0].explanation, 'Because.')

    for (const answer of [[2], [2]]) {
      const sitting = await start(afterAll.quiz)
      const shown = await results(afterAll.quiz)
      if (shown.length) assert.equal(shown[0].questions[0].correct_choices, undefined)
      await save(sitting, afterAll.questions[0], answer)
      await submit(sitting)
    }
    assert.deepEqual((await results(afterAll.quiz))[0].questions[0].correct_choices, [1])
  })
})

test('attempt limits, waiting time, no retake after passing and staff-granted extra attempts', async () => {
  const cooled = await makeQuiz('Cooldown', { cooldown_minutes: 60, attempt_limit: 3 }, [choice('Cool')])
  const once = await makeQuiz('Pass once', { retake_after_pass: false, attempt_limit: 3 }, [choice('Once')])
  const single = await makeQuiz('Single attempt', { attempt_limit: 1 }, [choice('Single')])
  await as(learner, async () => {
    await submit(await start(cooled.quiz))
    const waiting = await state(cooled.quiz)
    assert.equal(waiting.state, 'cooldown')
    assert.ok(new Date(waiting.available_at) > new Date())
    await assert.rejects(start(cooled.quiz), /Wait before your next attempt/)

    const sitting = await start(once.quiz)
    await save(sitting, once.questions[0], [1])
    await submit(sitting)
    assert.equal((await state(once.quiz)).state, 'passed')
    await assert.rejects(start(once.quiz), /already passed/)

    await submit(await start(single.quiz))
    assert.equal((await state(single.quiz)).state, 'no_attempts')
  })
  await as(learner, () => assert.rejects(db.query('select public.grant_quiz_attempts($1,$2,1)', [single.quiz, learner]), { code: '42501' }))
  await as(admin, () => db.query('select public.grant_quiz_attempts($1,$2,1)', [single.quiz, learner]))
  await as(learner, async () => {
    const current = await state(single.quiz)
    assert.equal(current.state, 'ready')
    assert.equal(current.attempts_allowed, 2)
    assert.ok(await start(single.quiz))
  })
  await as(other, async () => assert.equal((await state(single.quiz)).attempts_allowed, 1))
  assert.equal((await db.query("select count(*)::int from public.staff_audit_log where resource='quiz_attempt_grant'")).rows[0].count, 1)
})

test('quizzes can wait for lessons, a module or an opening time', async () => {
  const [intro, deep] = [nextId(), nextId()]
  await db.query(`insert into public.lessons (id,course_id,title,module_title,published,position)
    values ($1,$3,'Intro lesson','Basics',true,1),($2,$3,'Deep lesson','Advanced',true,2)`, [intro, deep, course])
  const byLessons = await makeQuiz('After half the lessons', { prerequisite: 'lessons', prerequisite_percent: 50 }, [choice('L')])
  const byModule = await makeQuiz('After Advanced', { prerequisite: 'module', prerequisite_module: 'Advanced' }, [choice('M')])
  const later = await makeQuiz('Opens tomorrow', { availability: 'window', opens_at: new Date(Date.now() + 86400000).toISOString() }, [choice('W')])
  await as(learner, async () => {
    assert.equal((await state(byLessons.quiz)).state, 'locked')
    assert.match((await state(byModule.quiz)).reason, /Advanced/)
    assert.equal((await state(later.quiz)).state, 'not_open')
    await assert.rejects(start(later.quiz), /not opened yet/)
    await db.query('select public.record_lesson_progress($1,$2,true)', [course, intro])
    assert.equal((await state(byLessons.quiz)).state, 'ready')
    assert.equal((await state(byModule.quiz)).state, 'locked')
    await db.query('select public.record_lesson_progress($1,$2,true)', [course, deep])
    assert.equal((await state(byModule.quiz)).state, 'ready')
  })
})

test('the score that counts follows the staff choice of highest, latest or first attempt', async () => {
  const latest = await makeQuiz('Latest counts', { score_policy: 'latest', pass_percent: 100 }, [choice('Latest')])
  await as(learner, async () => {
    const pass = await start(latest.quiz)
    await save(pass, latest.questions[0], [1])
    await submit(pass)
    await submit(await start(latest.quiz))
    const shown = await results(latest.quiz)
    assert.equal(shown.find(item => item.counted).passed, false)
    assert.equal((await state(latest.quiz)).passed, false)
  })
  await db.query("update public.course_quizzes set score_policy='highest' where id=$1", [latest.quiz])
  await as(learner, async () => assert.equal((await state(latest.quiz)).passed, true))
})

test('learners cannot read other learners attempts, saved answers or a sitting they do not own', async () => {
  const { quiz, questions } = await makeQuiz('Private attempts', {}, [choice('Private')])
  let sitting
  await as(learner, async () => {
    sitting = await start(quiz)
    await save(sitting, questions[0], [1])
  })
  await as(other, async () => {
    await assert.rejects(read(sitting), { code: '42501' })
    await assert.rejects(save(sitting, questions[0], [2]), { code: '42501' })
    await assert.rejects(submit(sitting), { code: '42501' })
    await assert.rejects(db.query('select * from public.timed_quiz_sittings'), { code: '42501' })
    assert.deepEqual((await db.query('select public.staff_quiz_attempts($1) as rows', [quiz])).rows[0].rows, [])
  })
})

test('builder checks roles, import idempotency, order, picture visibility and question history',async()=>{
  const {quiz}=await makeQuiz('Authoring',{navigation:'forward'},[],{publish:false})
  const request=nextId()
  const batch=['First','Next'].map(prompt=>({ prompt,choices:['Yes','No'],correct_choices:[1],marks:2 }))
  const append=(actor,items=batch)=>as(actor,()=>db.query('select public.append_quiz_import($1,$2,$3,$4) as n',
    [quiz,request,'example.pdf',JSON.stringify(items)]))
  const bank=async()=> (await db.query('select id,prompt,position,active from public.quiz_questions where quiz_id=$1 order by position',[quiz])).rows
  await assert.rejects(append(learner),/staff access/)
  await assert.rejects(append(admin,[batch[0],{...batch[1],correct_choices:[]}]),/Check question/)
  assert.equal((await bank()).length,0)
  await append(admin)
  await append(admin)
  assert.equal((await bank()).length,2)
  assert.equal((await db.query('select file_type from public.quiz_word_imports where request_id=$1',[request])).rows[0].file_type,'pdf')
  const [{id:a},{id:b}]=await bank()
  const move=ids=>as(admin,()=>db.query('select public.order_quiz_questions($1,$2)',[quiz,ids]))
  await assert.rejects(move([a,a]),/Reload/)
  await move([b,a])
  assert.deepEqual((await bank()).map(row=>row.id),[b,a])
  await db.query("update public.quiz_questions set image_path=id::text||'.webp' where quiz_id=$1",[quiz])
  await db.query('update public.course_quizzes set published=true where id=$1',[quiz])
  const sitting=await as(learner,()=>start(quiz))
  const reads=(actor,id)=>as(actor,async()=> (await db.query('select public.can_read_quiz_picture($1) as ok',[id+'.webp'])).rows[0].ok)
  assert.equal(await reads(learner,b),true)
  assert.equal(await reads(learner,a),false)
  assert.equal(await reads(other,b),false)
  const banner=actor=>as(actor,async()=> (await db.query('select public.quiz_attempt_banner($1) as info',[sitting])).rows[0].info)
  assert.equal((await banner(learner)).points,4)
  assert.equal(await banner(other),null)
  await as(learner,async()=>{await save(sitting,b,[1],true);await save(sitting,a,[1]);await submit(sitting)})
  assert.equal(await reads(learner,b),false)
  await db.query('update public.course_quizzes set published=false where id=$1',[quiz])
  await as(admin,()=>db.query('select public.remove_quiz_question($1,$2)',[quiz,b]))
  assert.equal((await bank()).find(item=>item.id===b).active,false)
  assert.equal((await bank()).length,2)
})

test('only an owner can read a Word upload, with expired handles limited to Storage deletion',async()=>{
  const fresh=nextId()+'.docx', expired=nextId()+'.docx'
  const uploads=async()=> (await db.query("select name from storage.objects where bucket_id='quiz-imports'")).rows
  const insert=(name,age)=>db.query("insert into storage.objects(bucket_id,name,owner_id,created_at) values ('quiz-imports',$1,$2,now()-$3::interval)",[name,admin,age])
  await assert.rejects(as(learner,()=>insert(fresh,'0 hours')),{code:'42501'})
  await as(admin,async()=>{
    await insert(fresh,'0 hours')
    await insert(expired,'25 hours')
    assert.deepEqual(await uploads(),[{name:fresh}])
  })
  assert.deepEqual(await as(owner,uploads),[])
  assert.deepEqual(await as(learner,uploads),[])
  await db.exec('set role anon')
  try{
    assert.deepEqual(await uploads(),[])
    assert.deepEqual((await db.query('select public.expired_quiz_sources() name')).rows,[{name:expired}])
    await db.exec("set request.storage_operation='object.get_authenticated'")
    assert.deepEqual(await uploads(),[])
    await db.exec("set request.storage_operation='object.delete_many'")
    assert.deepEqual(await uploads(),[{name:expired}])
  }finally{await db.exec('reset role; reset request.storage_operation')}
})
