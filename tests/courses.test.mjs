import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { PGlite } from '@electric-sql/pglite'
import { csvCell, financeFilters, orderIdRange } from '../lib/finance.js'
import { orderDisplayStatus } from '../lib/money.js'
import { parseQuizText, readQuizDocument } from '../lib/word-quiz.js'
import { orderNumber } from '../lib/order-number.js'

const db = new PGlite()
const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const [learner, stranger, admin, owner, unconfirmed, course, otherCourse, lesson, draft] =
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)
const path = `${course}/${lesson}/handout.pdf`

before(async () => {
  await applyLearningMigrations(db)
  for (const [user, email] of [[learner, 'learner'], [stranger, 'stranger'], [admin, 'admin'], [owner, 'owner']]) {
    await db.query('insert into auth.users values ($1, $2, now())', [user, `${email}@example.com`])
  }
  await db.query("insert into auth.users values ($1, 'pending@example.com', null)", [unconfirmed])
  await db.query("update public.profiles set role = 'admin' where id = $1", [admin])
  await db.query("update public.profiles set role = 'super_admin' where id = $1", [owner])
  await db.query("insert into public.courses (id, title, status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Pilot course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Other course','draft',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [course, otherCourse])
  await db.query("insert into public.lessons (id, course_id, title, has_handout, published) values ($1,$3,'Visible lesson',true,true),($2,$3,'Private draft',true,false)", [lesson, draft, course])
  await db.query("insert into storage.objects values ('course-handouts',$1),('course-handouts',$2)", [path, `${course}/${draft}/handout.pdf`])
})

after(() => db.close())

async function as(user, check) {
  await db.exec(user ? 'set role authenticated' : 'set role anon')
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ''])
    await check()
  } finally {
    await db.exec('reset role')
  }
}

const grant = (courseId = course, email = 'learner@example.com', reason = 'Pilot access') =>
  db.query('select public.grant_course_access($1,$2,$3)', [courseId, email, reason])
const setCommerce = (courseId, price, free, days, mode = null, value = null) =>
  db.query('select public.set_course_commerce($1,$2,$3,$4,$5,$6,$7)', [courseId, price, free, days, mode, value, 'Test terms'])
const record = (courseId = course, lessonId = lesson, complete = false) =>
  db.query('select public.record_lesson_progress($1,$2,$3)', [courseId, lessonId, complete])
const checkout = async (courseId, lessonId = null, coupon = null) =>
  (await db.query('select public.start_checkout($1,$2,$3) as id', [courseId, lessonId, coupon])).rows[0].id
const bankEvent = (order, kind, amount, reference, refundCredit = null) => db.query(
  "select public.record_dated_bank_event($1,$2,$3,$4,'Bank fixture',(now() at time zone 'Asia/Kolkata')::date,$5)",
  [order, kind, amount, reference, refundCredit])
const approveOrder = order => db.query('select public.approve_paid_course($1)', [order])
// Every quiz rule that course staff must choose before publishing, set to the original behaviour.
const quizRules = 'kind,pass_mode,cooldown_minutes,retake_after_pass,score_policy,result_timing,show_score,show_pass_fail,' +
  'show_question_results,show_correct_answers,show_explanations,navigation,shuffle_questions,shuffle_choices,question_selection,' +
  'tab_warning,timed,negative_marking,partial_marks,availability,prerequisite,show_rules'
const quizRuleValues = "'graded','percent',0,true,'highest','submit',true,true,true,false,false,'free',false,false,'all'," +
  "false,false,false,false,'always','none',true"

test('manual recovery is restricted to Super Admin and active learners and records the verification note', async () => {
  const recovery = () => db.query('select public.record_manual_recovery($1,$2) as email', ['learner@example.com', 'Verified by phone'])
  for (const user of [null, learner, admin]) await as(user, () => assert.rejects(recovery(), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(db.query('select public.record_manual_recovery($1,$2)', ['owner@example.com', 'Verified']), { code: 'P0002' })
    await assert.rejects(db.query('select public.record_manual_recovery($1,$2)', ['learner@example.com', ' ']), { code: '22023' })
    assert.equal((await recovery()).rows[0].email, 'learner@example.com')
    const audit = await db.query("select actor_id, subject_id, changes from public.staff_audit_log where resource='manual_recovery'")
    assert.equal(audit.rows.length, 1)
    assert.equal(audit.rows[0].actor_id, owner)
    assert.equal(audit.rows[0].subject_id, learner)
    assert.equal(audit.rows[0].changes.reason, 'Verified by phone')
  })
})

test('staff can edit courses and lessons, while learners cannot change either', async () => {
  await as(admin, async () => {
    assert.equal((await db.query('select id from public.courses')).rows.length, 2)
    assert.equal((await db.query("update public.courses set title='Updated' where id=$1 returning id", [course])).rows.length, 1)
    assert.equal((await db.query("update public.lessons set title='Updated' where id=$1 returning id", [lesson])).rows.length, 1)
    await assert.rejects(db.query('update public.lessons set course_id=$1 where id=$2', [otherCourse, lesson]), { code: '42501' })
  })
  await as(learner, async () => {
    await assert.rejects(db.query("insert into public.courses (title) values ('Unauthorised')"), { code: '42501' })
    await assert.rejects(db.query("insert into public.lessons (course_id,title) values ($1,'Unauthorised')", [course]), { code: '42501' })
  })
})

test('finance filter input and CSV spreadsheet cells preserve data safely', () => {
  const { args, invalid } = financeFilters({ from: '2026-12-01', to: '2026-12-09', amount: '5000.50', course, candidate: ' Learner ' })
  assert.equal(invalid, false)
  assert.equal(args.amount, 500050)
  assert.equal(args.candidate, 'Learner')
  assert.equal(financeFilters({ from: '2026-02-30' }).invalid, true)
  assert.equal(financeFilters({ from: '2026-12-09', to: '2026-12-01' }).invalid, true)
  assert.equal(csvCell('=1+1'), '"\'=1+1"')
  assert.equal(csvCell('Last, "First"'), '"Last, ""First"""')
  assert.equal(orderDisplayStatus({ status: 'approved', amount_paise: 500000, refunded_paise: 25000 }), 'Partially refunded')
  assert.equal(orderDisplayStatus({ status: 'pending', payment_due_at: '2000-01-01T00:00:00Z' }), 'Payment window expired')
})

test('manual approval requires Super Admin, a verified learner, a published course and a reason', async () => {
  for (const user of [null, learner, admin]) await as(user, () => assert.rejects(grant(), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(grant(course, 'pending@example.com'), { code: 'P0002' })
    await assert.rejects(grant(otherCourse), { code: '22023' })
    await assert.rejects(grant(course, 'learner@example.com', '  '), { code: '22023' })
  })
  await as(owner, () => grant(course, ' Learner@EXAMPLE.com '))
  await as(owner, () => grant(course, 'learner@example.com', 'Duplicate approval'))
  assert.deepEqual((await db.query('select learner_id,granted_by,grant_reason from public.course_enrolments')).rows, [
    { learner_id: learner, granted_by: owner, grant_reason: 'Pilot access' },
  ])
})

test('enrolment unlocks published lessons and their PDF only for the correct learner', async () => {
  await as(null, async () => {
    await assert.rejects(db.query('select id from public.lessons'), { code: '42501' })
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
    assert.deepEqual((await db.query('select * from public.public_course_outline($1)', [course])).rows,
      [{ title: 'Updated', module_title: '', position: 1 }])
    assert.deepEqual((await db.query('select * from public.public_course_outline($1)', [otherCourse])).rows, [])
  })
  await as(stranger, async () => {
    assert.deepEqual((await db.query('select id from public.lessons')).rows, [])
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
  })
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.lessons')).rows, [{ id: lesson }])
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [{ name: path }])
    const update = await db.query("update storage.objects set name='replacement' returning name")
    assert.deepEqual(update.rows, [])
    await assert.rejects(db.query("insert into storage.objects values ('course-handouts','unauthorised.pdf')"), { code: '42501' })
  })
})

test('progress is private, checks enrolment and course identity, and completion survives reopening', async () => {
  await as(stranger, () => assert.rejects(record(), { code: '42501' }))
  await as(learner, async () => {
    await assert.rejects(record(course, draft), { code: '42501' })
    await assert.rejects(record(otherCourse, lesson), { code: '42501' })
    await record()
    assert.equal((await db.query('select completed_at from public.lesson_progress')).rows[0].completed_at, null)
    await record(course, lesson, true)
    const completed = (await db.query('select completed_at from public.lesson_progress')).rows[0].completed_at
    assert.ok(completed)
    await record()
    assert.deepEqual((await db.query('select completed_at from public.lesson_progress')).rows, [{ completed_at: completed }])
  })
  await as(stranger, async () => assert.deepEqual((await db.query('select lesson_id from public.lesson_progress')).rows, []))
})

test('archiving blocks lesson and handout access while retaining history', async () => {
  await db.query("update public.courses set status='archived' where id=$1", [course])
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.lessons')).rows, [])
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
    await assert.rejects(record(), { code: '42501' })
    assert.equal((await db.query('select lesson_id from public.lesson_progress')).rows.length, 1)
  })
})

test('orders keep their original price and payment, approval and refunds are audited separately', async () => {
  await db.query("update public.courses set price_paise=50000,status='published' where id=$1", [otherCourse])
  const begin = () => db.query('select public.start_course_order($1) as id', [otherCourse])
  const bank = (order, kind, amount, reference) =>
    db.query('select public.record_bank_event($1,$2,$3,$4,$5)', [order, kind, amount, reference, 'Bank statement checked'])
  const approve = order => db.query('select public.approve_paid_course($1)', [order])
  let firstOrder, secondOrder
  await as(learner, async () => {
    firstOrder = (await begin()).rows[0].id
    assert.equal((await begin()).rows[0].id, firstOrder)
    await assert.rejects(bank(firstOrder, 'payment', 50000, 'ABC123'), { code: '42501' })
  })
  await as(stranger, async () => {
    secondOrder = (await begin()).rows[0].id
    assert.notEqual(firstOrder, secondOrder)
    assert.deepEqual((await db.query('select id from public.course_orders')).rows, [{ id: secondOrder }])
  })
  await db.query('update public.courses set price_paise=70000 where id=$1', [otherCourse])
  await as(admin, async () => {
    assert.deepEqual((await db.query('select id from public.course_orders')).rows, [])
    await assert.rejects(approve(firstOrder), { code: '42501' })
    await assert.rejects(grant(otherCourse), { code: '42501' })
    await assert.rejects(db.query('update public.courses set price_paise=null where id=$1', [otherCourse]), { code: '42501' })
  })
  await as(owner, async () => {
    await assert.rejects(approve(firstOrder), { code: '22023' })
    await assert.rejects(bank(firstOrder, 'payment', 0, 'ABC123'), { code: '22023' })
    await bank(firstOrder, 'payment', 50000, ' abc123 ')
    await bank(firstOrder, 'payment', 50000, 'ABC123')
    await assert.rejects(bank(secondOrder, 'payment', 50000, 'ABC123'), { code: '23505' })
  })
  await as(learner, async () => {
    assert.deepEqual((await db.query('select status,amount_paise from public.course_orders')).rows, [
      { status: 'paid', amount_paise: 50000 },
    ])
    assert.deepEqual((await db.query('select course_id from public.course_enrolments where course_id=$1', [otherCourse])).rows, [])
  })
  await as(owner, async () => {
    await approve(firstOrder)
    await approve(firstOrder)
    await bank(firstOrder, 'refund', 10000, 'REF123')
    await assert.rejects(bank(firstOrder, 'refund', 45000, 'REF124'), { code: '22023' })
    await bank(firstOrder, 'refund', 40000, 'REF125')
    const order = await db.query('select status,refunded_paise from public.course_orders where id=$1', [firstOrder])
    assert.deepEqual(order.rows, [{ status: 'refunded', refunded_paise: 50000 }])
    assert.equal((await db.query('select id from public.bank_payment_events where order_id=$1', [firstOrder])).rows.length, 3)
  })
})

test('quizzes hide the answers, score selections and require completion before issuing a certificate', async () => {
  const single = id(20)
  const multiple = id(21)
  const attempt = id(22)
  await db.query("update public.courses set status='published' where id=$1", [course])
  await db.query(`insert into public.course_quizzes (course_id,title,pass_percent,attempt_limit,published,${quizRules}) values ($1,'Quiz',100,2,false,${quizRuleValues})`, [course])
  await db.query("insert into public.quiz_questions (id,course_id,prompt,choices,correct_choices,position) values ($1,$3,'Single',array['One','Two'],array[1],1),($2,$3,'Multiple',array['One','Two','Three'],array[1,3],2)", [single, multiple, course])
  await db.query('update public.course_quizzes set published=true where course_id=$1', [course])
  const getQuiz = () => db.query('select public.read_course_quiz($1) as quiz', [course])
  const submit = (submission, answers) => db.query('select public.submit_course_quiz($1,$2,$3) as id',
    [course, submission, JSON.stringify(answers)])
  const claim = () => db.query('select public.issue_course_certificate($1) as id', [course])
  let certificateId
  await as(admin, () => db.query('update public.course_quizzes set published=false,first_published_at=null where course_id=$1', [course]))
  await as(learner, () => assert.rejects(claim(), { code: '22023' }))
  await as(admin, () => db.query('update public.course_quizzes set published=true where course_id=$1', [course]))
  await as(stranger, async () => {
    assert.equal((await getQuiz()).rows[0].quiz, null)
    await assert.rejects(submit(attempt, {}), { code: '42501' })
  })
  await as(learner, async () => {
    const quiz = (await getQuiz()).rows[0].quiz
    assert.deepEqual(quiz.questions.map(item => item.multiple), [false, true])
    assert.ok(quiz.questions.every(item => !Object.hasOwn(item, 'correct_choices')))
    assert.deepEqual((await db.query('select correct_choices from public.quiz_questions')).rows, [])
    await assert.rejects(claim(), { code: '22023' })
    await submit(id(23), { [single]: [1], [multiple]: [1, 2, 3] })
    await submit(attempt, { [single]: ['1'], [multiple]: ['3', '1', '1'] })
    await submit(attempt, {})
    await assert.rejects(submit(id(24), {}), { code: '22023' })
    assert.deepEqual((await db.query('select correct_count,passed from public.quiz_attempts order by correct_count')).rows,
      [{ correct_count: 1, passed: false }, { correct_count: 2, passed: true }])
    assert.deepEqual((await db.query('select question_feedback from public.quiz_attempts where id=$1', [id(23)])).rows[0].question_feedback,
      [{ prompt: 'Single', correct: true }, { prompt: 'Multiple', correct: false }])
    certificateId = (await claim()).rows[0].id
    assert.equal((await claim()).rows[0].id, certificateId)
  })
  await as(stranger, async () => {
    assert.deepEqual((await db.query('select id from public.quiz_attempts')).rows, [])
    assert.deepEqual((await db.query('select id from public.course_certificates')).rows, [])
  })
  await as(null, async () => {
    await assert.rejects(db.query('select * from public.verify_course_certificate($1)', [certificateId]), { code: '42501' })
    const { rows } = await db.query('select * from public.match_course_certificate($1,$2)', [certificateId, ' Learner '])
    assert.deepEqual(Object.keys(rows[0]), ['learner_name', 'course_title', 'issued_at', 'expires_at'])
    assert.equal((await db.query('select * from public.match_course_certificate($1,$2)', [certificateId, 'Wrong name'])).rows.length, 0)
  })
})

test('staff can record attendance once for an enrolled learner and only that learner can read it', async () => {
  const mark = (email = 'learner@example.com') => db.query('select public.mark_meet_attendance($1,$2,$3)', [course, lesson, email])
  await db.query("update public.lessons set meet_url='https://meet.google.com/example' where id=$1", [lesson])
  await as(learner, () => assert.rejects(mark(), { code: '42501' }))
  await as(admin, async () => {
    await assert.rejects(mark('stranger@example.com'), { code: '22023' })
    await mark()
    await mark()
  })
  await as(stranger, async () => assert.deepEqual((await db.query('select lesson_id from public.course_attendance')).rows, []))
  await as(learner, async () => assert.deepEqual((await db.query('select lesson_id from public.course_attendance')).rows, [{ lesson_id: lesson }]))
})

test('only Super Admin can change a verified account role and the audit history is protected', async () => {
  const change = (email, role) => db.query('select public.set_account_role($1,$2)', [email, role])
  await as(admin, async () => {
    await assert.rejects(change('stranger@example.com', 'admin'), { code: '42501' })
    assert.deepEqual((await db.query('select id from public.staff_audit_log')).rows, [])
  })
  await as(owner, async () => {
    await assert.rejects(change('pending@example.com', 'admin'), { code: 'P0002' })
    await assert.rejects(change('owner@example.com', 'learner'), { code: '22023' })
    await change('stranger@example.com', 'admin')
    await change('stranger@example.com', 'learner')
    const { rows } = await db.query("select actor_id, changes from public.staff_audit_log where resource='profiles' and subject_id=$1", [stranger])
    assert.equal(rows.length, 2)
    assert.ok(rows.every(row => row.actor_id === owner && row.changes.fields.join() === 'role'))
    await assert.rejects(db.query('delete from public.staff_audit_log'), { code: '42501' })
  })
  await as(stranger, async () => {
    assert.deepEqual((await db.query('select id from public.staff_audit_log')).rows, [])
  })
  await db.query("update public.lessons set body='Private teaching text' where id=$1", [lesson])
  const logged = await db.query("select changes from public.staff_audit_log where resource='lessons' and subject_id=$1", [lesson])
  assert.ok(logged.rows.some(row => row.changes.fields.includes('body')))
  assert.ok(!JSON.stringify(logged.rows).includes('Private teaching text'))
})

test('a verified learner can join a published free course once while priced or draft courses remain locked', async () => {
  const freeCourse = id(30)
  const hiddenCourse = id(31)
  await db.query("insert into public.courses (id,title,status,free_enrolment,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Free course','published',true,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Free draft','draft',true,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [freeCourse, hiddenCourse])
  const join = course => db.query('select public.join_free_course($1)', [course])
  await as(stranger, async () => {
    await assert.rejects(join(otherCourse), { code: '22023' })
    await assert.rejects(join(hiddenCourse), { code: '22023' })
    await join(freeCourse)
    await join(freeCourse)
    assert.deepEqual((await db.query('select course_id from public.course_enrolments')).rows, [{ course_id: freeCourse }])
  })
  await as(unconfirmed, () => assert.rejects(join(freeCourse), { code: '42501' }))
})

test('staff can see learner identity and learning history, but only Super Admin can read finance', async () => {
  for (const staff of [admin, owner]) await as(staff, async () => {
    const people = await db.query('select id,email from public.list_learners($1, 0, $2)', ['LEARNER@', course])
    assert.deepEqual(people.rows, [{ id: learner, email: 'learner@example.com' }])
    for (const table of ['course_enrolments', 'lesson_progress', 'quiz_attempts', 'course_certificates', 'course_attendance']) {
      assert.ok((await db.query(`select learner_id from public.${table} where learner_id=$1`, [learner])).rows.length > 0)
    }
  })
  const searchOrders = (candidate, courseId) => db.query(
    'select learner_email from public.finance_orders($1,$2,null,null,null,null,null) order by learner_email', [candidate, courseId])
  await as(admin, async () => assert.deepEqual((await searchOrders(null, otherCourse)).rows, []))
  await as(stranger, async () => {
    assert.deepEqual((await db.query('select * from public.staff_people(array[$1]::uuid[])', [learner])).rows, [])
    assert.deepEqual((await searchOrders(null, otherCourse)).rows, [])
  })
  await as(owner, async () => {
    assert.deepEqual((await searchOrders(null, otherCourse)).rows, [{ learner_email: 'learner@example.com' }, { learner_email: 'stranger@example.com' }])
    assert.deepEqual((await searchOrders('learner@', otherCourse)).rows, [{ learner_email: 'learner@example.com' }])
    const { rows: [{ id: found }] } = await db.query('select id from public.finance_orders($1,$2,null,null,null,null,null)', ['learner@', otherCourse])
    for (const text of [orderNumber(found), orderNumber(found).toLowerCase(), found]) {
      assert.ok((await db.query('select id from public.finance_orders(null,null,null,null,null,null,$1)', [text])).rows.some(row => row.id === found), text)
    }
    const { rows: [{ report }] } = await db.query('select public.finance_summary(null,$1,null,null,null,null,null) report', [otherCourse])
    assert.equal(report.gross, 50000)
    assert.equal(report.refunds, 50000)
    assert.equal(report.pending, 1)
    const { rows: entries } = await db.query('select learner_email,course_title,reason from public.finance_ledger(null,$1,null,null,null,null,$2)', [otherCourse, 'ABC123'])
    assert.equal(entries.length, 3)
    assert.ok(entries.every(row => row.learner_email === 'learner@example.com' && row.course_title === 'Other course' && row.reason))
    assert.equal((await db.query("select id from public.staff_audit_log where resource='bank_payment_events'")).rows.length, 3)
  })
})

test('revocation preserves history and blocks lesson, quiz, and a second self-enrolment', async () => {
  const revoke = account => db.query('select public.revoke_course_access($1,$2,$3)', [course, account, 'Pilot access ended'])
  await as(stranger, () => assert.rejects(revoke(learner), { code: '42501' }))
  await as(admin, () => assert.rejects(revoke(learner), { code: '42501' }))
  await as(owner, () => revoke(learner))
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.lessons')).rows, [])
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
    assert.equal((await db.query('select public.can_take_quiz($1) as allowed', [course])).rows[0].allowed, false)
    assert.equal((await db.query('select lesson_id from public.lesson_progress')).rows.length, 1)
    await assert.rejects(record(), { code: '42501' })
  })
  await db.query('update public.courses set free_enrolment=true where id=$1', [course])
  await as(learner, () => assert.rejects(db.query('select public.join_free_course($1)', [course]), { code: '42501' }))
  await as(owner, () => grant())
  await as(learner, async () => assert.equal((await db.query('select id from public.lessons')).rows.length, 1))
})

test('account deactivation revokes sessions and denies private operations with the old JWT', async () => {
  await db.query('insert into auth.sessions values ($1,$2)', [id(42), learner])
  const active = (account, value) => db.query('select public.set_account_active($1,$2,$3)', [account, value, 'Pilot access'] )
  await as(admin, () => assert.rejects(active(learner, false), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(active(owner, false), { code: '22023' })
    await active(learner, false)
  })
  assert.equal((await db.query('select id from auth.sessions where user_id=$1', [learner])).rows.length, 0)
  assert.equal((await db.query('select banned_until > now() banned from auth.users where id=$1', [learner])).rows[0].banned, true)
  await as(learner, async () => {
    await assert.rejects(db.query('select deactivation_reason from public.profiles where id=$1', [learner]), { code: '42501' })
    assert.deepEqual((await db.query('select id from public.course_orders')).rows, [])
    assert.deepEqual((await db.query('select id from public.learner_notifications')).rows, [])
    assert.deepEqual((await db.query('select * from public.learner_course_overview()')).rows, [])
    await assert.rejects(record(), { code: '42501' })
    await assert.rejects(db.query('select public.issue_course_certificate($1)', [course]), { code: '42501' })
  })
  await as(owner, () => active(learner, true))
  assert.equal((await db.query('select banned_until from auth.users where id=$1', [learner])).rows[0].banned_until, null)
  await as(learner, async () => {
    await db.query("select set_config('request.jwt.claim.session_id',$1,false)", [id(42)])
    assert.deepEqual((await db.query('select id from public.course_orders')).rows, [])
  })
  await db.query('insert into auth.sessions values ($1,$2)', [id(43), learner])
  await db.query("select set_config('request.jwt.claim.session_id',$1,false)", [id(43)])
  await as(learner, async () => {
    assert.ok((await db.query('select id from public.course_orders')).rows.length)
    assert.ok((await db.query('select id from public.learner_notifications')).rows.length)
  })
})

test('a course with no quiz can issue certificates and attendance gates follow course settings', async () => {
  const noQuiz = id(50), session = id(51)
  await db.query("insert into public.courses (id,title,status,certificate_attendance,certificate_lessons,certificate_quiz,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Live training','published',100,100,'if_configured',true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [noQuiz])
  await as(owner, () => grant(noQuiz))
  await db.query("insert into public.lessons (id,course_id,title,published,meet_url,session_starts_at) values ($1,$2,'Live session',true,'https://meet.google.com/example',now())", [session, noQuiz])
  await as(learner, () => record(noQuiz, session, true))
  const issue = () => db.query('select public.issue_course_certificate($1,$2) as id', [noQuiz, learner])
  await as(admin, () => assert.rejects(issue(), { code: '42501' }))
  await as(owner, () => assert.rejects(issue(), { code: '22023' }))
  await as(admin, () => db.query('select public.mark_meet_attendance($1,$2,$3)', [noQuiz, session, 'learner@example.com']))
  await as(owner, async () => {
    const first = (await issue()).rows[0].id
    assert.ok(first)
    assert.equal((await issue()).rows[0].id, first)
  })
  await as(stranger, () => assert.rejects(issue(), { code: '42501' }))
  await as(learner, async () => {
    const { rows } = await db.query('select * from public.learner_course_overview() where course_id=$1', [noQuiz])
    assert.equal(Number(rows[0].total_lessons), 1)
    assert.equal(Number(rows[0].completed_lessons), 1)
    assert.equal(rows[0].continue_lesson, session)
    assert.equal(rows[0].quiz_pending, false)
  })
})

test('a cancellation request keeps payment reconcilable until staff close the order', async () => {
  const close = (order, outcome) => db.query('select public.close_pending_order($1,$2,$3)', [order, outcome, 'No payment received'])
  const getOrder = () => db.query('select public.start_course_order($1) as id', [otherCourse])
  let pending, retry
  await as(stranger, async () => {
    pending = (await getOrder()).rows[0].id
    await assert.rejects(close(pending, 'failed'), { code: '42501' })
    await close(pending, 'cancelled')
    await close(pending, 'cancelled')
    assert.equal((await getOrder()).rows[0].id, pending)
    const { rows: [requested] } = await db.query('select status,cancellation_requested_at,payment_due_at,placed_at from public.course_orders where id=$1', [pending])
    assert.equal(requested.status, 'pending')
    assert.ok(requested.cancellation_requested_at)
    assert.equal(requested.payment_due_at - requested.placed_at, 72 * 60 * 60 * 1000)
  })
  await as(owner, () => close(pending, 'cancelled'))
  await as(stranger, async () => {
    retry = (await getOrder()).rows[0].id
    assert.notEqual(pending, retry)
  })
  await as(owner, async () => {
    await close(retry, 'failed')
    await assert.rejects(db.query('select public.approve_paid_course($1)', [retry]), { code: '22023' })
  })
  await as(stranger, async () => {
    assert.equal((await db.query('select public.has_course_access($1) as access', [otherCourse])).rows[0].access, false)
    assert.equal((await db.query("select id from public.learner_notifications where kind='payment'")).rows.length, 2)
  })
})

test('Worxana can record a verified UPI credit after the payment window and a cancellation request', async () => {
  const offer = id(171), order = id(172)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Reconciliation','published',23000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.course_orders (id,course_id,learner_id,amount_paise,placed_at,payment_due_at) values ($1,$2,$3,23000,now()-interval '96 hours',now()-interval '24 hours')", [order, offer, stranger])
  await as(stranger, () => db.query("select public.close_pending_order($1,'cancelled','Payment missed')", [order]))
  await as(owner, async () => {
    await db.query("select public.record_dated_bank_event($1,'payment',23000,'LATE-0172','Credit found in bank statement',(now() at time zone 'Asia/Kolkata')::date)", [order])
    assert.equal((await db.query('select status from public.course_orders where id=$1', [order])).rows[0].status, 'paid')
    await assert.rejects(db.query("select public.close_pending_order($1,'cancelled','No payment')", [order]), { code: '22023' })
  })
  await as(stranger, async () => {
    assert.equal((await db.query('select public.has_course_access($1) as allowed', [offer])).rows[0].allowed, false)
  })
})

test('the retired app password locks cannot be called by the browser or backend', async () => {
  const account = 'a'.repeat(64)
  const reserve = (key, source) => db.query('select public.reserve_password_attempt($1,$2) as wait', [key, source])
  await as(null, () => assert.rejects(reserve(account, 'b'.repeat(64)), { code: '42501' }))
  await as(learner, () => assert.rejects(reserve(account, 'b'.repeat(64)), { code: '42501' }))
  await db.exec('set role service_role')
  try {
    await assert.rejects(reserve(account, 'c'.repeat(64)), { code: '42501' })
  } finally {
    await db.exec('reset role')
  }
})

test('expired checkout reopens once, preserves the original amount, and logs the new due date', async () => {
  const offer = id(175), order = id(176)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Reopen checkout','published',23000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.course_orders (id,course_id,learner_id,amount_paise,placed_at,payment_due_at) values ($1,$2,$3,23000,now()-interval '96 hours',now()-interval '24 hours')", [order, offer, stranger])
  const start = () => db.query('select public.start_course_order($1) as id', [offer])
  await as(stranger, async () => {
    assert.equal((await start()).rows[0].id, order)
    assert.equal((await start()).rows[0].id, order)
    assert.deepEqual((await db.query("select status,amount_paise,payment_due_at > now()+interval '71 hours' as reopened from public.course_orders where id=$1", [order])).rows,
      [{ status: 'pending', amount_paise: 23000, reopened: true }])
  })
  await as(owner, async () => {
    const { rows } = await db.query("select changes from public.staff_audit_log where subject_id=$1 and changes->>'state'='Payment window reopened'", [order])
    assert.equal(rows.length, 1)
    assert.ok(Date.parse(rows[0].changes.previous_payment_due_at) < Date.parse(rows[0].changes.payment_due_at))
  })
  await as(stranger, () => db.query("select public.close_pending_order($1,'cancelled','Do not reopen')", [order]))
  await db.query("update public.course_orders set payment_due_at=now()-interval '1 minute' where id=$1", [order])
  await as(stranger, async () => {
    assert.equal((await start()).rows[0].id, order)
    assert.equal((await db.query('select payment_due_at<now() as expired from public.course_orders where id=$1', [order])).rows[0].expired, true)
  })
})

test('a lapsed unpaid order with stale terms is cancelled and replaced with an audited current quote', async () => {
  const offer = id(471), changedTax = id(472)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Repriced course','published',50000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'New tax','published',100,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer, changedTax])
  await as(owner, () => db.query(`select public.save_checkout_coupon(null,jsonb_build_object('code','REPRICE-471','discount_kind','percent',
    'discount_value',5000,'scope','all','valid_from',now()-interval '1 day','valid_to',now()+interval '1 day',
    'total_limit',1,'learner_limit',1),'Test coupon')`))
  let old, taxOrder
  await as(stranger, async () => { old = await checkout(offer, null, 'REPRICE-471'); taxOrder = await checkout(changedTax) })
  await as(owner, async () => {
    await setCommerce(offer, 60000, false, 365)
    await db.query('select public.set_course_tax($1,1000),public.set_course_tax($2,1)', [offer, changedTax])
  })
  await db.query("update public.checkout_coupons set enabled=false where code='REPRICE-471'")
  await db.query("update public.course_orders set payment_due_at=now()-interval '1 second' where id in ($1,$2)", [old, taxOrder])
  await as(stranger, async () => {
    const [reopened, repeat] = await Promise.all([checkout(offer), checkout(offer)])
    assert.equal(reopened, repeat)
    assert.notEqual(reopened, old)
    const { rows: [record] } = await db.query('select amount_paise,discount_paise,coupon_code from public.course_orders where id=$1', [reopened])
    assert.deepEqual(record, { amount_paise: 66000, discount_paise: 0, coupon_code: null })
    assert.notEqual(await checkout(changedTax), taxOrder)
  })
  assert.deepEqual((await db.query('select status,close_reason from public.course_orders where id=$1', [old])).rows,
    [{ status: 'cancelled', close_reason: 'Payment window lapsed, order re-priced' }])
  assert.equal((await db.query("select count(*)::int n from public.staff_audit_log where changes->>'replaces_order'=$1 or (subject_id=$1::uuid and changes->>'state'='Payment window lapsed, order re-priced')", [old])).rows[0].n, 2)
})

test('a learner can apply a coupon to their own current unpaid quote only once', async () => {
  const offer = id(475)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Coupon after checkout','published',50000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await as(owner, async () => {
    await db.query('select public.set_course_tax($1,1000)', [offer])
    await db.query(`select public.save_checkout_coupon(null,jsonb_build_object('code','AFTER-475','discount_kind','fixed',
      'discount_value',10000,'scope','all','valid_from',now()-interval '1 day','valid_to',now()+interval '1 day',
      'total_limit',1,'learner_limit',1),'Test coupon')`)
  })
  let order
  await as(learner, async () => { order = await checkout(offer) })
  const apply = () => db.query("select public.apply_order_coupon($1,'after-475') as id", [order])
  await as(stranger, () => assert.rejects(apply(), { code: '42501' }))
  await as(owner, async () => {
    await setCommerce(offer, 60000, false, 365)
    await db.query('select public.set_course_tax($1,1500)', [offer])
  })
  await as(learner, async () => {
    assert.equal((await apply()).rows[0].id, order)
    assert.equal(await checkout(offer, null, 'after-475'), order)
  })
  assert.deepEqual((await db.query('select amount_paise,subtotal_paise,tax_paise,discount_paise from public.course_orders where id=$1', [order])).rows,
    [{ amount_paise: 44000, subtotal_paise: 50000, tax_paise: 4000, discount_paise: 10000 }])
  assert.equal((await db.query("select count(*)::int n from public.staff_audit_log where subject_id=$1 and changes->>'state'='Coupon applied to unpaid order'", [order])).rows[0].n, 1)
  await as(owner, () => bankEvent(order, 'payment', 44000, 'APPLY-475'))
  await as(learner, () => assert.rejects(apply(), /open, unpaid orders/))
})

test('a bank credit for a repriced order reinstates the original quote and closes the unpaid replacement', async () => {
  const offer = id(477)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Late bank transfer','published',100000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  let oldOrder, replacement
  await as(learner, async () => { oldOrder = await checkout(offer) })
  await db.query("update public.course_orders set payment_due_at=now()-interval '1 hour' where id=$1", [oldOrder])
  await as(owner, () => setCommerce(offer, 120000, false, 365))
  await as(learner, async () => { replacement = await checkout(offer) })
  assert.notEqual(oldOrder, replacement)

  await as(admin, () => assert.rejects(bankEvent(oldOrder, 'payment', 100000, 'LATE-477'), { code: '42501' }))
  await as(owner, async () => {
    await bankEvent(oldOrder, 'payment', 100000, 'LATE-477')
    await bankEvent(oldOrder, 'payment', 100000, 'LATE-477')
    assert.deepEqual((await db.query('select status,received_paise,close_reason from public.course_orders where id=$1', [oldOrder])).rows,
      [{ status: 'paid', received_paise: 100000, close_reason: null }])
    assert.equal((await db.query('select close_reason from public.course_orders where id=$1', [replacement])).rows[0].close_reason,
      'Earlier order payment verified')
    await approveOrder(oldOrder)
    // If a second transfer arrived for the replacement, it can be recorded and refunded
    // without disturbing the purchase that already granted course access.
    await bankEvent(replacement, 'payment', 120000, 'LATE-SECOND-477')
    await assert.rejects(approveOrder(replacement), /verified payment is required/)
    await bankEvent(replacement, 'refund', 120000, 'REFUND-SECOND-477')
    assert.equal((await db.query('select count(*)::int as count from public.bank_payment_events where order_id=$1', [oldOrder])).rows[0].count, 1)
    assert.equal((await db.query("select count(*)::int as count from public.staff_audit_log where subject_id=any($1) and changes->>'state' in ('Earlier order reinstated after verified payment','Unpaid quote closed after earlier payment')", [[oldOrder, replacement]])).rows[0].count, 2)
  })
  assert.equal((await db.query('select source_order_id from public.course_enrolments where course_id=$1', [offer])).rows[0].source_order_id, oldOrder)
})

test('a previous coupon total can be recorded and approval waits for the excess refund', async () => {
  const offer = id(478)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Coupon after bank transfer','published',120000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await as(owner, () => db.query(`select public.save_checkout_coupon(null,jsonb_build_object('code','VERIFY-478','discount_kind','percent',
    'discount_value',1000,'scope','all','valid_from',now()-interval '1 day','valid_to',now()+interval '1 day',
    'total_limit',2,'learner_limit',1),'Test coupon')`))
  let order
  await as(stranger, async () => {
    order = await checkout(offer)
    await db.query("select public.apply_order_coupon($1,'VERIFY-478')", [order])
  })
  await as(owner, async () => {
    await bankEvent(order, 'payment', 120000, 'RECEIVED-478')
    await bankEvent(order, 'payment', 120000, 'RECEIVED-478')
    await assert.rejects(approveOrder(order), /Reconcile the verified amount/)
    await assert.rejects(bankEvent(order, 'refund', 120001, 'EXCESS-WRONG-478'), /Invalid refund amount/)
    await bankEvent(order, 'refund', 12000, 'EXCESS-478')
    await approveOrder(order)
    assert.deepEqual((await db.query('select status,amount_paise,received_paise,refunded_paise from public.course_orders where id=$1', [order])).rows,
      [{ status: 'approved', amount_paise: 108000, received_paise: 120000, refunded_paise: 12000 }])
    assert.deepEqual((await db.query("select kind,amount_paise from public.bank_payment_events where order_id=$1 order by kind", [order])).rows,
      [{ kind: 'payment', amount_paise: 120000 }, { kind: 'refund', amount_paise: 12000 }])
    await bankEvent(order, 'refund', 108000, 'FULL-478')
    assert.equal((await db.query('select status from public.course_orders where id=$1', [order])).rows[0].status, 'refunded')
  })
})

test('equal UPI credits are separate and refunding the duplicate preserves funded access', async () => {
  const offer = id(901)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Duplicate transfer fixture','published',100000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  let purchase, otherOrder
  await as(learner, async () => { purchase = await checkout(offer) })
  await as(stranger, async () => { otherOrder = await checkout(offer) })
  await as(owner, async () => {
    await bankEvent(purchase, 'payment', 100000, 'ORIGINAL-481')
    await approveOrder(purchase)
    await bankEvent(purchase, 'payment', 100000, 'DUPLICATE-481')
    await bankEvent(purchase, 'payment', 100000, ' duplicate-481 ')
    await assert.rejects(bankEvent(otherOrder, 'payment', 100000, 'DUPLICATE-481'), { code: '23505' })
    await assert.rejects(bankEvent(purchase, 'refund', 100000, 'REVIEW-481'), /Choose the payment/)
    const credits = (await db.query("select id,reference,funds_access from public.bank_payment_events where order_id=$1 order by reference", [purchase])).rows
    assert.deepEqual(credits.map(({ reference, funds_access }) => ({ reference, funds_access })), [
      { reference: 'DUPLICATE-481', funds_access: false }, { reference: 'ORIGINAL-481', funds_access: true },
    ])
    const [duplicate, original] = credits
    await assert.rejects(bankEvent(otherOrder, 'refund', 100000, 'WRONG-ORDER-481', duplicate.id), /Invalid refund/)
    await bankEvent(purchase, 'refund', 100000, 'RETURN-DUPLICATE-481', duplicate.id)
    await bankEvent(purchase, 'refund', 100000, 'RETURN-DUPLICATE-481', duplicate.id)
    await assert.rejects(bankEvent(purchase, 'refund', 100000, 'RETURN-DUPLICATE-481', original.id), { code: '23505' })
    const summary = (await db.query('select public.finance_checkout_summary(null,$1,null,null,null,null,null) as summary', [offer])).rows[0].summary
    assert.equal(summary.gross, 200000)
    assert.equal(summary.refunds, 100000)
    const exported = (await db.query('select kind,bank_reference,amount_paise,refund_of_reference from public.finance_checkout_ledger(null,$1,null,null,null,null,null) order by bank_reference', [offer])).rows
    assert.deepEqual(exported.map(row => [row.kind, row.bank_reference, row.amount_paise, row.refund_of_reference]), [
      ['payment', 'DUPLICATE-481', 100000, null], ['payment', 'ORIGINAL-481', 100000, null],
      ['refund', 'RETURN-DUPLICATE-481', 100000, 'DUPLICATE-481'],
    ])
    assert.deepEqual((await db.query('select status,received_paise,refunded_paise from public.course_orders where id=$1', [purchase])).rows,
      [{ status: 'approved', received_paise: 200000, refunded_paise: 100000 }])
  })
  await as(learner, async () => {
    assert.equal((await db.query('select public.has_course_access($1) as allowed', [offer])).rows[0].allowed, true)
    const receipt = (await db.query('select kind,amount_paise from public.order_payment_activity($1)', [purchase])).rows
    assert.equal(receipt.filter(row => row.kind === 'payment').reduce((sum, row) => sum + row.amount_paise, 0), 200000)
    assert.equal(receipt.filter(row => row.kind === 'refund').reduce((sum, row) => sum + row.amount_paise, 0), 100000)
  })
  await as(stranger, async () => assert.deepEqual((await db.query('select * from public.order_payment_activity($1)', [purchase])).rows, []))
  await as(owner, async () => {
    await bankEvent(purchase, 'payment', 5000, 'LATER-481')
    const original = (await db.query("select id from public.bank_payment_events where reference='ORIGINAL-481'")).rows[0]
    await bankEvent(purchase, 'refund', 100000, 'RETURN-ORIGINAL-481', original.id)
  })
  await as(learner, async () => assert.equal((await db.query('select public.has_course_access($1) as allowed', [offer])).rows[0].allowed, false))

  await as(owner, async () => {
    await bankEvent(otherOrder, 'payment', 100000, 'INITIAL-481')
    await bankEvent(otherOrder, 'payment', 100000, 'SECOND-481')
    await assert.rejects(approveOrder(otherOrder), /Reconcile the verified amount/)
    const extra = (await db.query("select id from public.bank_payment_events where reference='SECOND-481'")).rows[0]
    await bankEvent(otherOrder, 'refund', 100000, 'RETURN-SECOND-481', extra.id)
    await approveOrder(otherOrder)
    assert.deepEqual((await db.query("select reference from public.bank_payment_events where order_id=$1 and funds_access", [otherOrder])).rows,
      [{ reference: 'INITIAL-481' }])
  })
  await as(stranger, async () => assert.equal((await db.query('select public.has_course_access($1) as allowed', [offer])).rows[0].allowed, true))
})

test('unmatched underpayments and overpayments can be recorded and reconciled before approval', async () => {
  const offer = id(902)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Mismatch fixture','published',100000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  let purchase
  await as(learner, async () => { purchase = await checkout(offer) })
  await as(owner, async () => {
    await bankEvent(purchase, 'payment', 60000, 'SHORT-482')
    await assert.rejects(approveOrder(purchase), /Reconcile the verified amount/)
    await bankEvent(purchase, 'payment', 50000, 'BALANCE-482')
    await assert.rejects(approveOrder(purchase), /Reconcile the verified amount/)
    const credit = (await db.query("select id from public.bank_payment_events where reference='BALANCE-482'")).rows[0]
    await assert.rejects(bankEvent(purchase, 'refund', 50001, 'TOO-MUCH-482', credit.id), /Invalid refund/)
    await bankEvent(purchase, 'refund', 10000, 'EXCESS-482', credit.id)
    await approveOrder(purchase)
    assert.equal((await db.query('select count(*)::int n from public.bank_payment_events where order_id=$1 and funds_access', [purchase])).rows[0].n, 2)
  })
  await as(learner, async () => assert.equal((await db.query('select public.has_course_access($1) as allowed', [offer])).rows[0].allowed, true))
})

test('course access defaults apply when a learner first enrols', async () => {
  let offer
  await as(admin, async () => {
    const { rows } = await db.query("insert into public.courses (title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate,duration_minutes) values ('Thirty days','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true,60) returning id,default_access_days")
    offer = rows[0].id
    assert.equal(rows[0].default_access_days, 365)
    await assert.rejects(setCommerce(offer, null, true, 30), { code: '42501' })
  })
  await as(owner, () => setCommerce(offer, null, true, 30))
  await as(stranger, () => db.query('select public.join_free_course($1)', [offer]))
  await as(owner, () => setCommerce(offer, null, true, 60))
  await as(learner, () => db.query('select public.join_free_course($1)', [offer]))
  const { rows } = await db.query("select expires_at=granted_at+interval '30 days' as original_expiry from public.course_enrolments where course_id=$1 and learner_id=$2", [offer, stranger])
  assert.deepEqual(rows, [{ original_expiry: true }])
  assert.equal((await db.query("select expires_at=granted_at+interval '60 days' as new_expiry from public.course_enrolments where course_id=$1 and learner_id=$2", [offer, learner])).rows[0].new_expiry, true)
})

test('Super Admin can change the checkout window without rewriting existing open orders', async () => {
  const offer = id(401)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Checkout window setting','published',24600,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  const setWindow = hours => db.query("select public.set_payment_window($1,'Changed for the next batch')", [hours])
  const deadline = async order => (await db.query('select payment_due_at from public.course_orders where id=$1', [order])).rows[0].payment_due_at
  let first, second
  await as(learner, async () => { first = await checkout(offer) })
  const original = await deadline(first)
  for (const role of [learner, admin]) await as(role, () => assert.rejects(setWindow(24), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(setWindow(0), { code: '22023' })
    await setWindow(24)
    await setWindow(24)
  })
  await as(learner, async () => assert.equal(await checkout(offer), first))
  assert.deepEqual(await deadline(first), original)
  await as(stranger, async () => { second = await checkout(offer) })
  const span = order => db.query("select round(extract(epoch from payment_due_at-now())/3600)::int as hours from public.course_orders where id=$1", [order])
  assert.equal((await span(second)).rows[0].hours, 24)
  await db.query("update public.course_orders set payment_due_at=now()-interval '1 second' where id=$1", [first])
  await as(learner, async () => assert.equal(await checkout(offer), first))
  assert.equal((await span(first)).rows[0].hours, 24)
  const { rows } = await db.query("select changes from public.staff_audit_log where resource='checkout_settings'")
  assert.deepEqual(rows, [{ changes: { state: 'Payment window in hours', before: 72, after: 24, reason: 'Changed for the next batch' } }])
  await as(owner, () => setWindow(72))
})

test('a special lesson stays private until separately approved and access is capped and revoked on full refund', async () => {
  const offer = id(410), core = id(411), special = id(412)
  const asset = `${offer}/${special}/handout.pdf`
  const recording = 'https://drive.google.com/file/d/special/view'
  await db.query("insert into public.courses (id,title,status,certificate_quiz,certificate_lessons,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Separate lesson','published','none',100,0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published) values($1,$3,'Regular lesson',true),($2,$3,'Separate lesson',true)", [core, special, offer])
  await as(admin, async () => {
    await db.query("update public.lessons set is_special=true,has_handout=true,meet_url='https://meet.google.com/extra',session_starts_at=now()+interval '1 day',session_ends_at=now()+interval '25 hours',drive_url=$2 where id=$1", [special, recording])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [offer, special, recording])
    await assert.rejects(db.query('update public.lessons set special_price_paise=1 where id=$1', [special]), { code: '42501' })
    await assert.rejects(db.query("select public.set_special_lesson_commerce($1,$2,12300,30,'Sale terms')", [offer, special]), { code: '42501' })
  })
  await db.query("insert into storage.objects values ('course-handouts',$1,'{\"cacheControl\":\"max-age=0, private, no-store\"}')", [asset])
  await as(owner, async () => {
    await setCommerce(offer, null, false, 2)
    await db.query("select public.set_special_lesson_commerce($1,$2,12300,30,'Sale terms')", [offer, special])
  })
  await as(stranger, () => assert.rejects(checkout(offer, special), { code: '42501' }))
  await as(owner, () => grant(offer))
  const handout = () => db.query('select name from storage.objects where name=$1', [asset])
  const body = () => db.query('select meet_url from public.lessons where id=$1', [special])
  const readRecording = () => db.query('select public.read_lesson_recording($1,$2) as url', [offer, special])
  let order
  await as(learner, async () => {
    const { rows } = await db.query('select locked,session_starts_at,special_price_paise,special_access_days,course_expires_at is not null as has_parent_cap from public.learner_lesson_outline($1) where id=$2', [offer, special])
    assert.deepEqual(rows, [{ locked: true, session_starts_at: null, special_price_paise: 12300, special_access_days: 30, has_parent_cap: true }])
    assert.deepEqual((await body()).rows, [])
    assert.equal((await readRecording()).rows[0].url, null)
    assert.deepEqual((await handout()).rows, [])
    await assert.rejects(record(offer, special, false), { code: '42501' })
    await record(offer, core, true)
    assert.ok((await db.query('select public.issue_course_certificate($1) as id', [offer])).rows[0].id)
    const ids = await Promise.all([checkout(offer, special), checkout(offer, special)])
    assert.equal(ids[0], ids[1])
    order = ids[0]
  })
  await as(admin, () => assert.rejects(approveOrder(order), { code: '42501' }))
  await as(owner, async () => {
    await bankEvent(order, 'payment', 12300, 'EXTRA-PAID-410')
    await approveOrder(order)
    await approveOrder(order)
    assert.deepEqual((await db.query('select lesson_id,item_title from public.finance_checkout_orders(null,$1,null,null,null,null,null) where id=$2', [offer, order])).rows,
      [{ lesson_id: special, item_title: 'Separate lesson' }])
    await bankEvent(order, 'refund', 200, 'EXTRA-PART-410')
  })
  const cap = await db.query('select a.expires_at=e.expires_at as capped from public.special_lesson_access a join public.course_enrolments e using (course_id,learner_id) where a.order_id=$1', [order])
  assert.deepEqual(cap.rows, [{ capped: true }])
  await as(learner, async () => {
    assert.equal((await body()).rows.length, 1)
    assert.equal((await readRecording()).rows[0].url, recording)
    await db.query("select set_config('request.storage_operation','object.sign',false)")
    assert.deepEqual((await handout()).rows, [])
    await db.query("select set_config('request.storage_operation','object.get_authenticated_info',false)")
    assert.deepEqual((await handout()).rows, [])
    await db.query("select set_config('request.storage_operation','object.get_authenticated',false)")
    assert.deepEqual((await handout()).rows, [])
    assert.equal((await db.query('select public.has_lesson_access($1,$2) allowed', [offer, special])).rows[0].allowed, true)
    await record(offer, special, false)
  })
  await as(owner, () => bankEvent(order, 'refund', 12100, 'EXTRA-FULL-410'))
  await as(learner, async () => {
    assert.deepEqual((await handout()).rows, [])
    assert.equal((await readRecording()).rows[0].url, null)
    assert.equal((await db.query('select public.has_course_access($1) as access', [offer])).rows[0].access, true)
    assert.equal((await db.query('select id from public.course_certificates where course_id=$1', [offer])).rows.length, 1)
  })
  await as(owner, async () => {
    const { rows } = await db.query('select learner_email,end_reason from public.drive_sharing_to_remove() where lesson_id=$1', [special])
    assert.deepEqual(rows, [{ learner_email: 'learner@example.com', end_reason: 'Refunded' }])
  })
  await db.query("select set_config('request.storage_operation','',false)")
})

test('Drive cleanup respects shared-file access and records only one Super Admin acknowledgement', async () => {
  const first = id(481), second = id(482), firstLesson = id(483), secondLesson = id(484)
  const firstUrl = 'https://drive.google.com/file/d/shared-round5/view', secondUrl = 'https://drive.google.com/open?usp=sharing&id=shared-round5'
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Drive cleanup first','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Drive cleanup second','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [first, second])
  await db.query("insert into public.lessons(id,course_id,title,published,drive_url) values($1,$3,'Recording one',true,$5),($2,$4,'Recording two',true,$6)",
    [firstLesson, secondLesson, first, second, firstUrl, secondUrl])
  await as(admin, async () => {
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [first, firstLesson, firstUrl])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [second, secondLesson, secondUrl])
  })
  await as(owner, () => grant(first))
  await as(learner, () => record(first, firstLesson, true))
  await as(admin, async () => {
    await assert.rejects(db.query('update public.lessons set is_special=true where id=$1', [firstLesson]), /Create a new special lesson instead/)
    await db.query('update public.lessons set published=false where id=$1', [firstLesson])
    await assert.rejects(db.query('update public.lessons set is_special=true where id=$1', [firstLesson]), /Create a new special lesson instead/)
    await db.query('update public.lessons set published=true where id=$1', [firstLesson])
  })

  const list = () => db.query('select learner_id,lesson_id,recording_key,ended_at::text,end_reason from public.drive_sharing_to_remove() where course_id in ($1,$2)', [first, second])
  await as(owner, async () => {
    await db.query("select public.set_enrolment_expiry($1,$2,now()-interval '1 day','Batch ended')", [first, learner])
    assert.deepEqual((await list()).rows.map(row => row.end_reason), ['Expired'])
    await grant(second)
    assert.deepEqual((await list()).rows, [])
    await db.query("select public.revoke_course_access($1,$2,'Sharing ended')", [second, learner])
  })
  for (const role of [learner, admin]) await as(role, async () => assert.deepEqual((await list()).rows, []))
  let pending
  await as(owner, async () => {
    const { rows } = await list()
    assert.equal(rows.length, 1)
    ;[pending] = rows
    assert.equal(pending.lesson_id, secondLesson)
    assert.equal(pending.end_reason, 'Removed')
  })
  const mark = () => db.query('select public.mark_drive_sharing_removed($1,$2,$3)', [learner, pending.recording_key, pending.ended_at])
  await as(admin, () => assert.rejects(mark(), { code: '42501' }))
  await as(owner, async () => {
    await mark()
    await mark()
    assert.deepEqual((await list()).rows, [])
    assert.deepEqual((await db.query("select actor_id,changes->>'reason' reason from public.staff_audit_log where subject_id=$1 and resource='drive_sharing_removals'", [secondLesson])).rows,
      [{ actor_id: owner, reason: 'Removed' }])
  })
})

test('scoped coupons enforce validity, reward identity and caps and release a closed unpaid reservation', async () => {
  const offer = id(420), second = id(421), bonus = id(422)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Coupon course','published',50000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Other coupon course','published',50000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($3,'Reward course','published',50000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer, second, bonus])
  const now = Date.now(), day = 86_400_000
  const normal = { code: 'FIFTY-420', discount_kind: 'percent', discount_value: 5000, scope: 'courses', course_ids: [offer, second],
    valid_from: new Date(now - day), valid_to: new Date(now + day), total_limit: 2, learner_limit: 1 }
  const coupon = config => db.query("select public.save_checkout_coupon(null,$1,'Launch offer')", [JSON.stringify(config)])
  for (const role of [admin, learner]) await as(role, () => assert.rejects(coupon(normal), { code: '42501' }))
  await as(owner, async () => {
    await coupon(normal)
    await coupon({ ...normal, code: 'ENDED-420', valid_from: new Date(now - 2 * day), valid_to: new Date(now - day) })
    await coupon({ ...normal, code: 'FUTURE-420', valid_from: new Date(now + day), valid_to: new Date(now + 2 * day) })
    await coupon({ ...normal, code: 'WINNER-422', discount_kind: 'fixed', discount_value: 50000, total_limit: 1,
      course_ids: [bonus], learner_id: stranger })
    await db.query('select public.set_course_tax($1,1000)', [offer])
  })
  let reservation
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.checkout_coupons')).rows, [])
    await assert.rejects(checkout(bonus, null, 'WINNER-422'), /another learner/)
    await assert.rejects(checkout(bonus, null, 'FIFTY-420'), /does not apply/)
    await assert.rejects(checkout(offer, null, 'ENDED-420'), /expired/)
    await assert.rejects(checkout(offer, null, 'FUTURE-420'), /cannot be used yet/)
    reservation = await checkout(offer, null, ' fifty-420 ')
    assert.deepEqual((await db.query('select subtotal_paise,discount_paise,tax_paise,amount_paise from public.course_orders where id=$1', [reservation])).rows,
      [{ subtotal_paise: 50000, discount_paise: 25000, tax_paise: 2500, amount_paise: 27500 }])
    await assert.rejects(checkout(second, null, 'FIFTY-420'), /usage limit/)
  })
  await as(owner, () => db.query("select public.close_pending_order($1,'cancelled','Verified nothing received')", [reservation]))
  await as(learner, async () => assert.ok(await checkout(second, null, 'FIFTY-420')))
  await as(stranger, async () => {
    assert.ok(await checkout(offer, null, 'FIFTY-420'))
    assert.equal((await db.query("select count(*)::int as count from public.learner_notifications where kind='coupon' and message like '%WINNER-422%' ")).rows[0].count, 1)
    const [one, two] = await Promise.all([checkout(bonus, null, 'WINNER-422'), checkout(bonus, null, 'WINNER-422')])
    assert.equal(one, two)
    assert.deepEqual((await db.query('select status,amount_paise from public.course_orders where id=$1', [one])).rows, [{ status: 'approved', amount_paise: 0 }])
    assert.equal((await db.query('select public.has_course_access($1) as access', [bonus])).rows[0].access, true)
  })
  assert.equal((await db.query("select count(*)::int as count from public.staff_audit_log where resource='checkout_coupons' and changes->>'state'='Coupon use released' and changes->>'order'=$1", [reservation])).rows[0].count, 1)
})

test('an expired paid learner can buy the course again at the returning price with an independent grant', async () => {
  const offer = id(430)
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Returning learner','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await as(owner, () => setCommerce(offer, 40000, false, 40, 'percent', 2500))
  let first, later
  await as(learner, async () => { first = await checkout(offer) })
  await as(owner, async () => {
    await bankEvent(first, 'payment', 40000, 'RETURN-FIRST-430')
    await approveOrder(first)
  })
  await as(learner, () => assert.rejects(checkout(offer), /already have access/))
  await db.query("update public.course_enrolments set granted_at=now()-interval '41 days',expires_at=now()-interval '1 day' where course_id=$1 and learner_id=$2", [offer, learner])
  await as(learner, async () => {
    later = await checkout(offer)
    assert.notEqual(later, first)
    assert.equal(await checkout(offer), later)
    assert.equal((await db.query('select amount_paise from public.course_orders where id=$1', [later])).rows[0].amount_paise, 30000)
  })
  await as(owner, async () => {
    await setCommerce(offer, 40000, false, 55, 'fixed', 20000)
    await bankEvent(later, 'payment', 30000, 'RETURN-LATER-430')
    await approveOrder(later)
    await bankEvent(first, 'refund', 40000, 'RETURN-OLD-REFUND-430')
    assert.ok((await db.query('select source_order_id from public.course_access_history where course_id=$1', [offer])).rows.some(row => row.source_order_id === first))
  })
  const { rows } = await db.query("select source_order_id,expires_at=granted_at+interval '55 days' as new_period,revoked_at from public.course_enrolments where course_id=$1", [offer])
  assert.deepEqual(rows, [{ source_order_id: later, new_period: true, revoked_at: null }])
})

test('Word import previews the template and commits one complete batch only for content staff', async () => {
  const offer = id(440)
  const bytes = await readFile(new URL('../public/worxana-quiz-template.docx', import.meta.url))
  const preview = await readQuizDocument(new File([bytes], 'Worxana quiz.docx', { type: 'application/octet-stream' }))
  assert.deepEqual(preview.errors, [])
  assert.deepEqual(preview.questions.map(question => question.correct_choices), [[1], [1, 2]])
  assert.deepEqual(preview.warnings, [])
  assert.match((await readQuizDocument(new File([bytes], 'Worxana quiz.doc'))).errors[0], /Save As .docx/)
  assert.match((await readQuizDocument(new File([Buffer.alloc(2 * 1024 * 1024 + 1)], 'oversize.docx'))).errors[0], /2 MB/)
  assert.match((await readQuizDocument(new File(['Not a ZIP'], 'false.docx'))).errors[0], /could not be read/)
  assert.deepEqual(parseQuizText('Question?\nA. One\nB. Two\nANSWER: B\n\nBad question\nA) Duplicate\nB) duplicate\nANSWER: A').errors,
    ['Question 2: choices must be different.'])
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Bulk quiz','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query(`insert into public.course_quizzes(course_id,title,pass_percent,attempt_limit,${quizRules}) values($1,'Draft quiz',70,3,${quizRuleValues})`, [offer])
  const importFile = (request, mode, questions = preview.questions) => db.query(
    'select public.import_quiz_questions($1,$2,$3,$4,$5) as added',
    [offer, request, preview.name, mode, JSON.stringify(questions)])
  const count = async () => (await db.query('select count(*)::int as count from public.quiz_questions where course_id=$1', [offer])).rows[0].count
  await as(learner, () => assert.rejects(importFile(id(441), 'append'), { code: '42501' }))
  await as(admin, async () => {
    assert.equal((await importFile(id(441), 'append')).rows[0].added, 2)
    assert.equal((await importFile(id(441), 'append')).rows[0].added, 2)
    assert.equal(await count(), 2)
    const bad = [preview.questions[0], { ...preview.questions[1], correct_choices: [9] }]
    await assert.rejects(importFile(id(442), 'replace', bad), /Question 2/)
    assert.equal(await count(), 2)
    await importFile(id(443), 'replace', preview.questions.slice(1))
    assert.equal(await count(), 1)
    await db.query('update public.course_quizzes set published=true where course_id=$1', [offer])
    await assert.rejects(importFile(id(444), 'append'), /Unpublish the quiz/)
  })
  assert.equal((await db.query("select id from public.staff_audit_log where resource='quiz_word_import' and subject_id=$1 and actor_id=$2", [offer, admin])).rows.length, 2)
})

test('only Super Admin can restore paid access, and a full refund revokes lessons, quizzes and the certificate', async () => {
  const offer = id(61), unit = id(62), question = id(63)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_quiz,certificate_lessons,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Paid pilot','published',500000,'none',100,0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published) values($1,$2,'Paid lesson',true)", [unit, offer])
  await db.query("insert into public.course_quizzes(course_id,title) values($1,'Paid quiz')", [offer])
  await db.query("insert into public.quiz_questions(id,course_id,prompt,choices,correct_choices) values($1,$2,'Question',array['A','B'],array[1])", [question, offer])
  await db.query('update public.course_quizzes set published=true where course_id=$1', [offer])
  const start = () => db.query('select public.start_course_order($1) as id', [offer])
  const access = () => db.query('select public.has_course_access($1) as allowed', [offer])
  const bank = (orderId, kind, amount, reference, date) => db.query(
    'select public.record_dated_bank_event($1,$2,$3,$4,$5,$6)', [orderId, kind, amount, reference, 'Verified bank statement', date])
  let order, certificate
  await as(learner, async () => { order = (await start()).rows[0].id })
  await db.query("update public.course_orders set placed_at='2025-11-30 04:00Z' where id=$1", [order])
  await as(owner, async () => {
    await assert.rejects(bank(order, 'payment', 500000, 'BEFORE-061', '2025-11-29'), { code: '22023' })
    assert.equal((await db.query('select status from public.course_orders where id=$1', [order])).rows[0].status, 'pending')
    await bank(order, 'payment', 500000, 'PAID-061', '2025-12-01')
    await db.query('select public.approve_paid_course($1)', [order])
  })
  await as(learner, async () => {
    await record(offer, unit, true)
    certificate = (await db.query('select public.issue_course_certificate($1) as id', [offer])).rows[0].id
  })
  await as(owner, () => db.query('select public.revoke_course_access($1,$2,$3)', [offer, learner, 'Manual pause']))
  await as(learner, () => assert.rejects(start(), { code: '22023' }))
  const restore = reason => db.query('select public.staff_restore_paid_access($1,$2,$3)', [offer, learner, reason])
  await as(admin, () => assert.rejects(restore('Restore paid seat'), { code: '42501' }))
  await as(owner, () => restore('Restore paid seat'))
  await as(learner, async () => assert.equal((await access()).rows[0].allowed, true))
  await as(owner, () => bank(order, 'refund', 100000, 'PART-061', '2025-12-02'))
  await as(learner, async () => assert.equal((await access()).rows[0].allowed, true))
  await as(owner, async () => {
    await bank(order, 'refund', 400000, 'FULL-061', '2025-12-03')
    await bank(order, 'refund', 400000, 'FULL-061', '2025-12-03')
    const summary = day => db.query('select public.finance_summary(null,$1,$2,$2,null,null,null) as data', [offer, day])
    assert.equal((await summary('2025-11-30')).rows[0].data.gross, 0)
    assert.equal((await summary('2025-12-01')).rows[0].data.gross, 500000)
    assert.equal((await summary('2025-12-01')).rows[0].data.refunds, 0)
    assert.equal((await summary('2025-12-03')).rows[0].data.refunds, 400000)
    const { rows } = await db.query("select kind from public.finance_dated_ledger(null,$1,'2025-12-01','2025-12-01',null,null,null)", [offer])
    assert.deepEqual(rows, [{ kind: 'payment' }])
  })
  await as(learner, async () => {
    assert.equal((await access()).rows[0].allowed, false)
    assert.equal((await db.query('select id from public.lessons where id=$1', [unit])).rows.length, 0)
    assert.equal((await db.query('select public.can_take_quiz($1) as allowed', [offer])).rows[0].allowed, false)
    assert.equal((await db.query('select id from public.course_certificates where id=$1', [certificate])).rows.length, 0)
    await assert.rejects(db.query('select public.issue_course_certificate($1)', [offer]), { code: '22023' })
    assert.notEqual((await start()).rows[0].id, order)
  })
  await as(null, async () => assert.equal((await db.query('select * from public.match_course_certificate($1,$2)', [certificate, 'learner'])).rows.length, 0))
  await as(owner, () => assert.rejects(restore('No longer paid'), { code: '22023' }))
})

test('comp access cancels a pending order and clears requests to pay', async () => {
  const offer = id(70)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Scholarship course','published',500000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  let order
  await as(learner, async () => { order = (await db.query('select public.start_course_order($1) as id', [offer])).rows[0].id })
  await as(owner, () => grant(offer, 'learner@example.com', 'Approved scholarship'))
  await as(learner, async () => {
    assert.equal((await db.query('select status from public.course_orders where id=$1', [order])).rows[0].status, 'cancelled')
    await assert.rejects(db.query('select public.start_course_order($1)', [offer]), { code: '22023' })
  })
})

test('draft quizzes are optional by default and future or premature session records cannot earn a certificate', async () => {
  const offer = id(80), session = id(81)
  await db.query("insert into public.courses (id,title,status,certificate_attendance,certificate_lessons,certificate_quiz,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Session pilot','published',100,100,'if_configured',true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published,meet_url,session_starts_at) values($1,$2,'Live lesson',true,'https://meet.google.com/live-class',now()+interval '1 week')", [session, offer])
  await db.query("insert into public.course_quizzes(course_id,title) values($1,'Unpublished quiz')", [offer])
  const mark = () => db.query('select public.mark_meet_attendance($1,$2,$3)', [offer, session, 'learner@example.com'])
  const issue = () => db.query('select public.issue_course_certificate($1,$2) as id', [offer, learner])
  await as(owner, () => grant(offer))
  await as(admin, async () => {
    await assert.rejects(db.query('update public.course_quizzes set published=true where course_id=$1', [offer]), { code: '22023' })
    await assert.rejects(mark(), { code: '22023' })
  })
  await as(learner, () => assert.rejects(record(offer, session, true), { code: '22023' }))
  await db.query("insert into public.lesson_progress(learner_id,course_id,lesson_id,completed_at) values($1,$2,$3,now()-interval '1 week')", [learner, offer, session])
  await db.query("insert into public.course_attendance(learner_id,course_id,lesson_id,marked_by,marked_at) values($1,$2,$3,$4,now()-interval '1 week')", [learner, offer, session, admin])
  await as(owner, () => assert.rejects(issue(), { code: '22023' }))
  await db.query("update public.lessons set session_starts_at=now()-interval '1 hour' where id=$1", [session])
  await as(learner, () => record(offer, session, true))
  await as(owner, () => assert.rejects(issue(), { code: '22023' }))
  await as(admin, mark)
  await as(owner, async () => assert.ok((await issue()).rows[0].id))
})

test('price changes, PDF replacement, attendance and staff-issued certificates are auditable', async () => {
  const first = id(91), second = id(92)
  await as(owner, () => setCommerce(otherCourse, 77700, false, 365))
  await as(admin, async () => {
    await db.query('update public.lessons set handout_version=$1 where id=$2', [first, lesson])
    await db.query('update public.lessons set handout_version=$1 where id=$2', [second, lesson])
  })
  await as(owner, async () => {
    const { rows } = await db.query("select resource,actor_id,changes from public.staff_audit_log where resource in ('course_price','lesson_handout','course_attendance','course_certificate')")
    assert.ok(rows.some(row => row.resource === 'course_price' && row.changes.before_price_paise === 70000 && row.changes.after_price_paise === 77700))
    assert.ok(rows.some(row => row.resource === 'lesson_handout' && row.changes.before_version === first && row.changes.after_version === second))
    assert.ok(rows.some(row => row.resource === 'course_attendance' && row.actor_id === admin))
    assert.ok(rows.some(row => row.resource === 'course_certificate' && row.actor_id === owner && row.changes.state === 'Issued'))
  })
})

test('attendance corrections record the prior value, the new value and the reason', async () => {
  const offer = id(80), session = id(81)
  await as(admin, () => db.query('select public.set_meet_attendance($1,$2,$3,$4,$5)', [offer, session, learner, false, 'Marked the wrong person']))
  await as(owner, async () => {
    const { rows } = await db.query("select changes from public.staff_audit_log where resource='course_attendance' and subject_id=$1", [learner])
    assert.ok(rows.some(({ changes }) => changes.before === 'Present' && changes.after === 'Absent' && changes.reason === 'Marked the wrong person'))
  })
})

test('the learner schedule keeps a class visible until its end and respects enrolment', async () => {
  const session = id(81)
  const schedule = () => db.query('select in_progress from public.dashboard_sessions() where id=$1', [session])
  await db.query("update public.lessons set session_starts_at=now()-interval '10 minutes',session_ends_at=now()+interval '30 minutes' where id=$1", [session])
  await as(stranger, async () => assert.deepEqual((await schedule()).rows, []))
  await as(learner, async () => assert.deepEqual((await schedule()).rows, [{ in_progress: true }]))
  await db.query("update public.lessons set session_ends_at=now()-interval '1 minute' where id=$1", [session])
  await as(learner, async () => assert.deepEqual((await schedule()).rows, []))
})

test('staff can preserve, archive or delete lessons and learners cannot read revision history or unrestricted paid recordings', async () => {
  const offer = id(100), recording = id(101), unused = id(102)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Paid recording','published',500000,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published,drive_url) values($1,$3,'Recording',true,'https://drive.google.com/file/d/example/view'),($2,$3,'Unused draft',false,null)", [recording, unused, offer])
  await as(owner, () => grant(offer))
  await as(admin, async () => {
    await db.query("update public.lessons set body='## Lecture notes' where id=$1", [recording])
    assert.equal((await db.query('select id from public.lesson_revisions where lesson_id=$1', [recording])).rows.length, 2)
    await assert.rejects(db.query("select public.change_lesson_lifecycle($1,$2,'delete')", [offer, recording]), { code: '22023' })
    await db.query("select public.change_lesson_lifecycle($1,$2,'delete')", [offer, unused])
  })
  await as(learner, async () => {
    await assert.rejects(db.query('select drive_url from public.lessons where id=$1', [recording]), { code: '42501' })
    assert.equal((await db.query('select public.read_lesson_recording($1,$2) as url', [offer, recording])).rows[0].url, null)
    assert.deepEqual((await db.query('select id from public.lesson_revisions')).rows, [])
  })
  await as(admin, () => db.query("select public.confirm_restricted_drive($1,$2,'https://drive.google.com/file/d/example/view')", [offer, recording]))
  await as(learner, async () => assert.match((await db.query('select public.read_lesson_recording($1,$2) as url', [offer, recording])).rows[0].url, /drive\.google\.com/))
  await as(admin, () => db.query("update public.lessons set drive_url='https://drive.google.com/file/d/replacement/view' where id=$1", [recording]))
  await as(learner, async () => assert.equal((await db.query('select public.read_lesson_recording($1,$2) as url', [offer, recording])).rows[0].url, null))
  await as(admin, () => db.query("select public.change_lesson_lifecycle($1,$2,'archive')", [offer, recording]))
  await as(learner, async () => assert.deepEqual((await db.query('select id from public.lessons where id=$1', [recording])).rows, []))
})

test('replacing a Drive recording queues its former file after the last entitlement ends', async () => {
  const firstCourse = id(483), secondCourse = id(484), firstLesson = id(485), secondLesson = id(486)
  const fileA = 'https://drive.google.com/file/d/shared-old-483/view'
  const sameFileA = 'https://drive.google.com/open?id=shared-old-483'
  const fileB = 'https://drive.google.com/file/d/new-file-483/view'
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'First recording course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Second recording course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [firstCourse, secondCourse])
  await db.query("insert into public.lessons(id,course_id,title,drive_url,published) values($1,$2,'First lesson',$3,true),($4,$5,'Second lesson',$6,true)",
    [firstLesson, firstCourse, fileA, secondLesson, secondCourse, sameFileA])
  await as(admin, async () => {
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [firstCourse, firstLesson, fileA])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [secondCourse, secondLesson, sameFileA])
  })
  await as(owner, async () => {
    await grant(firstCourse)
    await grant(secondCourse)
    await grant(firstCourse, 'stranger@example.com')
  })
  await as(admin, async () => {
    await db.query('update public.lessons set drive_url=$2 where id=$1', [firstLesson, fileB])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)', [firstCourse, firstLesson, fileB])
  })
  const queue = () => db.query("select learner_id,recording_url,recording_key,ended_at,end_reason from public.drive_sharing_to_remove() where recording_url in ($1,$2,$3) order by learner_id", [fileA, sameFileA, fileB])
  await as(owner, async () => {
    const { rows } = await queue()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].learner_id, stranger)
    assert.equal(rows[0].recording_url, fileA)
    assert.equal(rows[0].end_reason, 'Recording replaced')
    const mark = () => db.query('select public.mark_drive_sharing_removed($1,$2,$3)', [stranger, rows[0].recording_key, rows[0].ended_at])
    await mark()
    await mark()
    assert.deepEqual((await queue()).rows, [])
    assert.equal((await db.query("select count(*)::int n from public.staff_audit_log where resource='drive_sharing_removals' and subject_id=$1 and changes->>'learner'=$2", [firstLesson, stranger])).rows[0].n, 1)
    await db.query('select public.revoke_course_access($1,$2,$3)', [secondCourse, learner, 'Fixture course ended'])
    const after = (await queue()).rows
    assert.equal(after.length, 1)
    assert.equal(after[0].learner_id, learner)
    assert.equal(after[0].recording_key, rows[0].recording_key)
    assert.equal(after[0].recording_url, sameFileA)
  })
})

test('the special attendance roster uses session-time eligibility and keeps historical marks', async () => {
  const offer = id(487), special = id(488)
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Special attendance fixture','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published,is_special,special_price_paise,meet_url,session_starts_at) values($1,$2,'Private class',true,true,25000,'https://meet.google.com/special-fixture',now()-interval '1 hour')", [special, offer])
  await as(owner, async () => {
    await grant(offer)
    await grant(offer, 'stranger@example.com')
  })
  await db.query("update public.course_enrolments set granted_at=now()-interval '2 hours' where course_id=$1", [offer])
  let order
  await as(learner, async () => { order = await checkout(offer, special) })
  await as(owner, async () => {
    await bankEvent(order, 'payment', 25000, 'SESSION-487')
    await approveOrder(order)
  })
  await db.query("update public.special_lesson_access set starts_at=now()-interval '2 hours' where order_id=$1", [order])
  const roster = () => db.query('select learner_id,present from public.course_attendance_roster($1,$2)', [offer, special])
  const mark = (learnerId, present, reason = null) =>
    db.query('select public.set_meet_attendance($1,$2,$3,$4,$5)', [offer, special, learnerId, present, reason])
  await as(admin, async () => {
    assert.deepEqual((await roster()).rows, [{ learner_id: learner, present: null }])
    await assert.rejects(mark(stranger, true), /must have session access/)
    await mark(learner, true)
  })
  await db.query("update public.special_lesson_access set expires_at=now()-interval '90 minutes' where order_id=$1", [order])
  await as(admin, async () => {
    assert.deepEqual((await roster()).rows, [{ learner_id: learner, present: true }])
    await mark(learner, false, 'Corrected against the attendance register')
    assert.deepEqual((await roster()).rows, [{ learner_id: learner, present: false }])
  })
})

test('attendance distinguishes absent and unmarked learners, and expiry retains history while closing access', async () => {
  const offer = id(110), live = id(111)
  await db.query("insert into public.courses (id,title,status,certificate_attendance,certificate_lessons,certificate_quiz,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Attendance course','published',100,100,'if_configured',true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published,meet_url) values ($1,$2,'Meet class',true,'https://meet.google.com/class')", [live, offer])
  const set = (present, reason) => db.query('select public.set_meet_attendance($1,$2,$3,$4,$5)', [offer, live, learner, present, reason])
  const roster = () => db.query('select present from public.course_attendance_roster($1,$2)', [offer, live])
  await as(owner, () => grant(offer))
  await as(admin, async () => {
    assert.deepEqual((await roster()).rows, [{ present: null }])
    await set(false, null)
    assert.deepEqual((await roster()).rows, [{ present: false }])
    await assert.rejects(set(true, null), { code: '22023' })
  })
  await as(learner, async () => {
    await record(offer, live, true)
    await assert.rejects(db.query('select public.issue_course_certificate($1)', [offer]), { code: '22023' })
    assert.deepEqual((await roster()).rows, [])
  })
  const expire = () => db.query("select public.set_enrolment_expiry($1,$2,now()-interval '1 second',$3)", [offer, learner, 'Access period ended'])
  await as(admin, () => set(true, 'Corrected against attendance sheet'))
  await as(admin, () => assert.rejects(expire(), { code: '42501' }))
  await as(owner, expire)
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.lessons where id=$1', [live])).rows, [])
    await assert.rejects(record(offer, live, true), { code: '42501' })
    assert.equal((await db.query('select lesson_id from public.lesson_progress where lesson_id=$1', [live])).rows.length, 1)
    assert.deepEqual((await db.query('select course_id from public.learner_course_overview() where course_id=$1', [offer])).rows, [])
  })
})

test('learning paths reveal only published courses and checkout keeps its original tax breakdown', async () => {
  const offer = id(120), nextCourse = id(121), pathId = id(122)
  await db.query("insert into public.courses (id,title,status,price_paise,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'First course','published',1505,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Second course','published',null,100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer, nextCourse])
  await as(admin, async () => {
    await assert.rejects(db.query('select public.set_course_tax($1,1000)', [offer]), { code: '42501' })
    await db.query("insert into public.learning_paths(id,title,course_ids,published) values($1,'Published path',array[$2,$3]::uuid[],true)", [pathId, offer, nextCourse])
    await db.query("insert into public.learning_paths(title,course_ids) values('Hidden path',array[$1]::uuid[])", [offer])
  })
  await as(null, async () => {
    const rows = (await db.query('select title,courses from public.published_learning_paths()')).rows
    assert.deepEqual(rows.map(row => row.title), ['Published path'])
    assert.deepEqual(rows[0].courses.map(item => item.id), [offer, nextCourse])
  })
  await as(owner, () => db.query('select public.set_course_tax($1,1000)', [offer]))
  let order
  await as(learner, async () => { order = (await db.query('select public.start_course_order($1) as id', [offer])).rows[0].id })
  await as(owner, () => db.query('select public.set_course_tax($1,2000)', [offer]))
  await as(learner, async () => {
    assert.deepEqual((await db.query('select amount_paise,tax_paise from public.course_orders where id=$1', [order])).rows,
      [{ amount_paise: 1656, tax_paise: 151 }])
    assert.equal((await db.query('select public.start_course_order($1) as id', [offer])).rows[0].id, order)
  })
  await db.query("update public.courses set status='archived' where id=$1", [nextCourse])
  await as(null, async () => assert.equal((await db.query('select courses from public.published_learning_paths()')).rows[0].courses.length, 1))
})

test('timed quizzes keep the deadline, accept a delayed submission once and refuse work beyond the grace window', async () => {
  const offer = id(130), question = id(131)
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Timed quiz','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.course_quizzes(course_id,title,time_limit_minutes,attempt_limit,pass_percent) values($1,'Timed',5,2,70)", [offer])
  await db.query("insert into public.quiz_questions(id,course_id,prompt,choices,correct_choices) values($1,$2,'Choose A',array['A','B'],array[1])", [question, offer])
  await db.query('update public.course_quizzes set published=true where course_id=$1', [offer])
  await as(owner, () => grant(offer))
  const start = () => db.query('select public.start_timed_quiz($1) as id', [offer])
  const read = async () => (await db.query('select public.read_course_quiz($1) as quiz', [offer])).rows[0].quiz
  const submit = attempt => db.query('select public.submit_course_quiz($1,$2,$3)', [offer, attempt, JSON.stringify({ [question]: [1] })])
  let attempt
  await as(learner, async () => {
    assert.deepEqual((await read()).questions, [])
    await assert.rejects(submit(id(132)), { code: '22023' })
    attempt = (await start()).rows[0].id
    assert.equal((await start()).rows[0].id, attempt)
    assert.equal((await read()).questions.length, 1)
    assert.ok((await read()).remaining_ms <= 5 * 60 * 1000)
  })
  await db.query("update public.timed_quiz_sittings set expires_at=now()-interval '5 seconds' where id=$1", [attempt])
  let next
  await as(learner, async () => {
    const quiz = await read()
    assert.equal(quiz.grace_pending, true)
    assert.equal(quiz.sitting_id, null)
    assert.deepEqual(quiz.questions, [])
    assert.equal((await start()).rows[0].id, attempt)
    await submit(attempt)
    await submit(attempt)
    assert.deepEqual((await db.query('select correct_count,passed from public.quiz_attempts where id=$1', [attempt])).rows,
      [{ correct_count: 1, passed: true }])
    assert.equal((await read()).attempts_used, 1)
    next = (await start()).rows[0].id
  })
  await db.query("update public.timed_quiz_sittings set expires_at=now()-interval '31 seconds' where id=$1", [next])
  await as(learner, async () => {
    await assert.rejects(submit(next), { code: '22023' })
    assert.equal((await read()).grace_pending, false)
    assert.equal((await read()).attempts_used, 2)
    await assert.rejects(start(), { code: '22023' })
  })
})

test('new Google learners accept the policies for their own account before accessing courses', async () => {
  const googleLearner = id(910), inactiveGoogleLearner = id(911)
  await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
    ($1,'google-fixture@example.invalid',now(),'{"role":"super_admin"}','{"provider":"google"}'),
    ($2,'inactive-google@example.invalid',now(),'{}','{"provider":"google"}')`, [googleLearner, inactiveGoogleLearner])
  await as(owner, () => grant(course, 'google-fixture@example.invalid'))
  await as(null, () => assert.rejects(db.query('select public.accept_account_policies()'), { code: '42501' }))
  await as(learner, async () => {
    assert.equal((await db.query('select public.accept_account_policies() as accepted')).rows[0].accepted, true)
    assert.deepEqual((await db.query('select terms_required from public.profiles')).rows, [{ terms_required: false }])
  })
  const acceptedAt = async user => (await db.query('select terms_accepted_at from public.profiles where id=$1', [user])).rows[0].terms_accepted_at
  assert.equal(await acceptedAt(learner), null)
  await as(googleLearner, async () => {
    assert.deepEqual((await db.query('select role,terms_required from public.profiles')).rows,
      [{ role: 'learner', terms_required: true }])
    assert.equal((await db.query('select public.has_course_access($1) as open', [course])).rows[0].open, false)
    assert.equal((await db.query('select public.accept_account_policies() as accepted')).rows[0].accepted, true)
    assert.equal((await db.query('select terms_required from public.profiles')).rows[0].terms_required, false)
    assert.equal((await db.query('select public.has_course_access($1) as open', [course])).rows[0].open, true)
  })
  const firstAcceptance = await acceptedAt(googleLearner)
  assert.ok(firstAcceptance)
  await as(googleLearner, async () => assert.equal((await db.query('select public.accept_account_policies() as accepted')).rows[0].accepted, true))
  assert.deepEqual(await acceptedAt(googleLearner), firstAcceptance)
  await as(owner, () => db.query("select public.set_account_active($1,false,'Deactivated Google fixture')", [inactiveGoogleLearner]))
  await as(inactiveGoogleLearner, async () => {
    assert.equal((await db.query('select public.accept_account_policies() as accepted')).rows[0].accepted, false)
  })
  assert.equal(await acceptedAt(inactiveGoogleLearner), null)
})

test('Audit A: archived and replaced Drive links count once until the last published share ends', async () => {
  const firstCourse = id(940), thirdCourse = id(941)
  const archived = id(942), replaced = id(943), third = id(944)
  const fileA = 'https://drive.google.com/file/d/audit-shared-A/view'
  const aliasA = 'https://drive.google.com/open?id=audit-shared-A'
  const fileB = 'https://drive.google.com/file/d/audit-replacement-B/view'
  const observed = {}
  const pending = async () => (await db.query(
    'select recording_url from public.drive_sharing_to_remove() where learner_id=$1 and recording_url=any($2::text[])',
    [learner, [fileA, aliasA, fileB]]
  )).rows.map(row => row.recording_url === fileB ? 'B' : 'A').sort()
  const confirm = (courseId, lessonId, url) =>
    db.query('select public.confirm_restricted_drive($1,$2,$3)', [courseId, lessonId, url])

  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Drive audit course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Third Drive audit course','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [firstCourse, thirdCourse])
  await db.query("insert into public.lessons(id,course_id,title,drive_url,published) values($1,$3,'Archived share',$4,true),($2,$3,'Replaced share',$5,true)",
    [archived, replaced, firstCourse, fileA, aliasA])
  await as(owner, () => grant(firstCourse))
  await as(admin, async () => {
    await confirm(firstCourse, archived, fileA)
    await confirm(firstCourse, replaced, aliasA)
    await db.query("select public.change_lesson_lifecycle($1,$2,'archive')", [firstCourse, archived])
  })
  await as(owner, async () => { observed.afterArchiving = await pending() })
  await as(admin, async () => {
    await db.query('update public.lessons set drive_url=$2 where id=$1', [replaced, fileB])
    await confirm(firstCourse, replaced, fileB)
  })
  await as(owner, async () => { observed.afterReplacement = await pending() })

  await db.query("insert into public.lessons(id,course_id,title,drive_url,published) values($1,$2,'Third published share',$3,true)", [third, thirdCourse, fileA])
  await as(admin, () => confirm(thirdCourse, third, fileA))
  await as(owner, async () => {
    await grant(thirdCourse)
    observed.withThirdShare = await pending()
    await db.query("select public.revoke_course_access($1,$2,'Third share access ended')", [thirdCourse, learner])
    observed.afterThirdShareEnded = await pending()
  })

  assert.deepEqual(observed, {
    afterArchiving: [], afterReplacement: ['A'], withThirdShare: [], afterThirdShareEnded: ['A'],
  })
})

test('Audit follow-up: archiving the last course queues Drive removal once', async () => {
  const first = id(970), second = id(971), sole = id(972), firstLesson = id(973), secondLesson = id(974), soleLesson = id(975)
  const a = 'https://drive.google.com/file/d/audit-course-shared/view'
  const b = 'https://drive.google.com/file/d/audit-course-new/view'
  const only = 'https://drive.google.com/file/d/audit-course-sole/view'
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'First','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($2,'Second','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true),($3,'Sole','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [first,second,sole])
  await db.query("insert into public.lessons(id,course_id,title,drive_url,published) values($1,$4,'First',$7,true),($2,$5,'Second',$7,true),($3,$6,'Sole',$8,true)", [firstLesson,secondLesson,soleLesson,first,second,sole,a,only])
  await as(owner, async () => { await grant(first); await grant(second); await grant(sole) })
  await as(admin, async () => {
    for (const [c,l,u] of [[first,firstLesson,a],[second,secondLesson,a],[sole,soleLesson,only]]) await db.query('select public.confirm_restricted_drive($1,$2,$3)',[c,l,u])
    await db.query('update public.lessons set drive_url=$2 where id=$1',[firstLesson,b])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)',[first,firstLesson,b])
  })
  const pending = () => db.query('select recording_url,recording_key,ended_at from public.drive_sharing_to_remove() where learner_id=$1 and recording_url=any($2::text[])',[learner,[a,b,only]])
  await as(owner, async () => assert.equal((await pending()).rows.length,0))
  await as(admin, () => db.query("update public.courses set status='archived' where id=any($1::uuid[])",[[second,sole]]))
  await as(learner, async () => assert.equal((await db.query('select public.has_course_access($1) as allowed',[second])).rows[0].allowed,false))
  await as(owner, async () => {
    const rows=(await pending()).rows
    assert.deepEqual(rows.map(r=>r.recording_url).sort(),[a,only].sort())
    for(const row of rows) {
      await db.query('select public.mark_drive_sharing_removed($1,$2,$3)',[learner,row.recording_key,row.ended_at])
      await db.query('select public.mark_drive_sharing_removed($1,$2,$3)',[learner,row.recording_key,row.ended_at])
    }
    assert.equal((await pending()).rows.length,0)
  })
})

test('Audit follow-up: acknowledged course removal stays cleared until access resumes', async () => {
  const course=id(980), lesson=id(981), url='https://drive.google.com/file/d/audit-ack-continuity/view'
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate,duration_minutes) values ($1,'Acknowledgement continuity','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true,60)",[course])
  await db.query("insert into public.lessons(id,course_id,title,drive_url,published) values($1,$2,'Recording',$3,true)",[lesson,course,url])
  await as(owner,()=>grant(course))
  await as(admin,()=>db.query('select public.confirm_restricted_drive($1,$2,$3)',[course,lesson,url]))
  const queue=()=>db.query('select recording_key,ended_at::text from public.drive_sharing_to_remove() where learner_id=$1 and recording_url=$2',[learner,url])
  const acknowledge=async row=>db.query('select public.mark_drive_sharing_removed($1,$2,$3)',[learner,row.recording_key,row.ended_at])
  await as(admin,()=>db.query("update public.courses set status='archived' where id=$1",[course]))
  let first
  await as(owner,async()=>{ const rows=(await queue()).rows; assert.equal(rows.length,1); first=rows[0]; await acknowledge(first); assert.equal((await queue()).rows.length,0) })
  await as(admin,()=>db.query('update public.lessons set published=false where id=$1',[lesson]))
  await as(owner,async()=>assert.equal((await queue()).rows.length,0,'Lesson archival must not requeue an acknowledged removal'))
  await as(admin,async()=>{
    await db.query("update public.courses set status='published' where id=$1",[course])
    await db.query('update public.lessons set published=true where id=$1',[lesson])
    await db.query('select public.confirm_restricted_drive($1,$2,$3)',[course,lesson,url])
  })
  await as(learner,async()=>assert.equal((await db.query('select public.has_lesson_access($1,$2) as allowed',[course,lesson])).rows[0].allowed,true))
  await as(owner,async()=>assert.equal((await queue()).rows.length,0))
  await as(admin,()=>db.query("update public.courses set status='archived' where id=$1",[course]))
  await as(owner,async()=>{ const rows=(await queue()).rows; assert.equal(rows.length,1); assert.notEqual(String(rows[0].ended_at),String(first.ended_at)); await acknowledge(rows[0]); assert.equal((await queue()).rows.length,0) })
})

test('Audit C: staff can first mark special attendance after a post-session course revocation', async () => {
  const offer = id(950), special = id(951), lateLearner = id(952), courseOnly = id(953)
  const learnerCases = [[learner, 'learner@example.com'], [stranger, 'stranger@example.com'],
    [lateLearner, 'audit-late@example.com'], [courseOnly, 'audit-course-only@example.com']]
  const observed = { firstMark: {} }

  await db.query('insert into auth.users values ($1,$2,now()),($3,$4,now())',
    [lateLearner, learnerCases[2][1], courseOnly, learnerCases[3][1]])
  await db.query("insert into public.courses (id,title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ($1,'Attendance after revocation audit','published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days','results','open',365,false,false,false,true,true)", [offer])
  await db.query("insert into public.lessons(id,course_id,title,published,is_special,special_price_paise,meet_url,session_starts_at) values($1,$2,'Past special session',true,true,25000,'https://meet.google.com/audit-session',now()-interval '1 hour')",
    [special, offer])
  await as(owner, async () => {
    for (const [, email] of learnerCases) await grant(offer, email)
  })
  await db.query("update public.course_enrolments set granted_at=now()-interval '3 hours' where course_id=$1 and learner_id<>$2", [offer, lateLearner])
  for (const [index, [person]] of learnerCases.slice(0, 3).entries()) {
    let order
    await as(person, async () => { order = await checkout(offer, special) })
    await as(owner, async () => {
      await bankEvent(order, 'payment', 25000, 'AUDIT-ATTENDANCE-' + index)
      await approveOrder(order)
    })
  }
  await db.query("update public.special_lesson_access set starts_at=now()-interval '2 hours' where lesson_id=$1 and learner_id<>$2", [special, lateLearner])
  await as(owner, async () => {
    await db.query("select public.revoke_course_access($1,$2,'Course revoked after the session')", [offer, learner])
    await db.query("select public.revoke_course_access($1,$2,'Course revoked before the session')", [offer, stranger])
  })
  await db.query("update public.course_enrolments set revoked_at=now()-interval '90 minutes' where course_id=$1 and learner_id=$2", [offer, stranger])

  const roster = () => db.query('select learner_id,present from public.course_attendance_roster($1,$2) order by learner_id', [offer, special])
  await as(admin, async () => {
    observed.initialRoster = (await roster()).rows
    for (const [person, name] of [[learner, 'revokedAfter'], [stranger, 'revokedBefore'], [lateLearner, 'enrolledAfter'], [courseOnly, 'noSpecialAccess']]) {
      try {
        await db.query('select public.set_meet_attendance($1,$2,$3,true,null)', [offer, special, person])
        observed.firstMark[name] = 'saved'
      } catch (error) {
        assert.equal(error.code, '22023')
        assert.match(error.message, /must have session access/)
        observed.firstMark[name] = 'refused'
      }
    }
    observed.savedRoster = (await roster()).rows
  })

  assert.deepEqual(observed, {
    initialRoster: [{ learner_id: learner, present: null }],
    firstMark: { revokedAfter: 'saved', revokedBefore: 'refused', enrolledAfter: 'refused', noSpecialAccess: 'refused' },
    savedRoster: [{ learner_id: learner, present: true }],
  })
})

test('finance filters: one search box, cancellation requests and order numbers', () => {
  const search = financeFilters({ search: ' asha ', candidate: 'old', reference: 'old' })
  assert.deepEqual([search.values.search, search.args.candidate, search.args.reference], ['asha', null, null])
  const cancelling = financeFilters({ status: 'cancellation' })
  assert.deepEqual([cancelling.values.status, cancelling.args.stage, cancelling.cancelling], ['cancellation', 'pending', true])
  assert.deepEqual([financeFilters({ status: 'paid' }).args.stage, financeFilters({ status: 'other' }).args.stage], ['paid', null])
  assert.deepEqual(orderIdRange('16F6021A'), ['16f6021a-0000-0000-0000-000000000000', '16f6021a-ffff-ffff-ffff-ffffffffffff'])
  assert.equal(orderIdRange('UTR4100938221'), null)
  assert.equal(orderIdRange('16'), null)
})
