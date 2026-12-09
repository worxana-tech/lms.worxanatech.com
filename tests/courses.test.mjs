import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { csvCell, financeFilters } from '../lib/finance.js'

const db = new PGlite()
const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const [learner, stranger, admin, owner, unconfirmed, course, otherCourse, lesson, draft] =
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)
const path = `${course}/${lesson}/handout.pdf`

before(async () => {
  await db.exec(`
    create schema auth;
    create schema storage;
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb, banned_until timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id));
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable
      as $$ select jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
    grant usage on schema auth, storage to authenticated, anon;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text references storage.buckets(id), name text);
    alter table storage.objects enable row level security;
    grant select, insert, update on storage.objects to authenticated, anon;
  `)
  for (const file of ['202612090001_foundation.sql', '202612090002_courses.sql', '202612090003_payments.sql', '202612090004_assessments.sql', '202612090005_staff_audit.sql', '202612090006_pilot_access.sql', '202612090007_pilot_finance.sql', '202612090008_pilot_learning.sql']) {
    const migration = new URL(`../supabase/migrations/${file}`, import.meta.url)
    await db.exec(await readFile(migration, 'utf8'))
  }
  for (const [user, email] of [[learner, 'learner'], [stranger, 'stranger'], [admin, 'admin'], [owner, 'owner']]) {
    await db.query('insert into auth.users values ($1, $2, now())', [user, `${email}@example.com`])
  }
  await db.query("insert into auth.users values ($1, 'pending@example.com', null)", [unconfirmed])
  await db.query("update public.profiles set role = 'admin' where id = $1", [admin])
  await db.query("update public.profiles set role = 'super_admin' where id = $1", [owner])
  await db.query("insert into public.courses (id, title, status) values ($1,'Pilot course','published'),($2,'Other course','draft')", [course, otherCourse])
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
const record = (courseId = course, lessonId = lesson, complete = false) =>
  db.query('select public.record_lesson_progress($1,$2,$3)', [courseId, lessonId, complete])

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
})

test('manual approval requires staff, a verified learner, a published course and a reason', async () => {
  for (const user of [null, learner]) await as(user, () => assert.rejects(grant(), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(grant(course, 'pending@example.com'), { code: 'P0002' })
    await assert.rejects(grant(otherCourse), { code: '22023' })
    await assert.rejects(grant(course, 'learner@example.com', '  '), { code: '22023' })
  })
  await as(admin, () => grant(course, ' Learner@EXAMPLE.com '))
  await as(owner, () => grant(course, 'learner@example.com', 'Duplicate approval'))
  assert.deepEqual((await db.query('select learner_id,granted_by,grant_reason from public.course_enrolments')).rows, [
    { learner_id: learner, granted_by: admin, grant_reason: 'Pilot access' },
  ])
})

test('enrolment unlocks published lessons and their PDF only for the correct learner', async () => {
  await as(null, async () => {
    await assert.rejects(db.query('select id from public.lessons'), { code: '42501' })
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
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
    await assert.rejects(bank(firstOrder, 'payment', 70000, 'ABC123'), { code: '22023' })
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
  await db.query("insert into public.course_quizzes (course_id,title,pass_percent,attempt_limit,published) values ($1,'Quiz',100,2,true)", [course])
  await db.query("insert into public.quiz_questions (id,course_id,prompt,choices,correct_choices,position) values ($1,$3,'Single',array['One','Two'],array[1],1),($2,$3,'Multiple',array['One','Two','Three'],array[1,3],2)", [single, multiple, course])
  const getQuiz = () => db.query('select public.read_course_quiz($1) as quiz', [course])
  const submit = (submission, answers) => db.query('select public.submit_course_quiz($1,$2,$3) as id',
    [course, submission, JSON.stringify(answers)])
  const claim = () => db.query('select public.issue_course_certificate($1) as id', [course])
  let certificateId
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
    certificateId = (await claim()).rows[0].id
    assert.equal((await claim()).rows[0].id, certificateId)
  })
  await as(stranger, async () => {
    assert.deepEqual((await db.query('select id from public.quiz_attempts')).rows, [])
    assert.deepEqual((await db.query('select id from public.course_certificates')).rows, [])
  })
  await as(null, async () => {
    const { rows } = await db.query('select * from public.verify_course_certificate($1)', [certificateId])
    assert.deepEqual(Object.keys(rows[0]), ['course_title', 'issued_at'])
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
  await db.query("insert into public.courses (id,title,status,free_enrolment) values ($1,'Free course','published',true),($2,'Free draft','draft',true)", [freeCourse, hiddenCourse])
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
  await as(admin, () => revoke(learner))
  await as(learner, async () => {
    assert.deepEqual((await db.query('select id from public.lessons')).rows, [])
    assert.deepEqual((await db.query('select name from storage.objects')).rows, [])
    assert.equal((await db.query('select public.can_take_quiz($1) as allowed', [course])).rows[0].allowed, false)
    assert.equal((await db.query('select lesson_id from public.lesson_progress')).rows.length, 1)
    await assert.rejects(record(), { code: '42501' })
  })
  await db.query('update public.courses set free_enrolment=true where id=$1', [course])
  await as(learner, () => assert.rejects(db.query('select public.join_free_course($1)', [course]), { code: '42501' }))
  await as(admin, () => grant())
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
  await db.query("insert into public.courses (id,title,status,certificate_attendance) values ($1,'Live training','published',100)", [noQuiz])
  await db.query("insert into public.lessons (id,course_id,title,published,meet_url,session_starts_at) values ($1,$2,'Live session',true,'https://meet.google.com/example',now())", [session, noQuiz])
  await as(admin, () => grant(noQuiz))
  await as(learner, () => record(noQuiz, session, true))
  const issue = () => db.query('select public.issue_course_certificate($1,$2) as id', [noQuiz, learner])
  await as(admin, async () => {
    await assert.rejects(issue(), { code: '22023' })
    await db.query('select public.mark_meet_attendance($1,$2,$3)', [noQuiz, session, 'learner@example.com'])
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

test('unpaid orders can be cancelled or failed without giving course access, and a learner can retry', async () => {
  const close = (order, outcome) => db.query('select public.close_pending_order($1,$2,$3)', [order, outcome, 'No payment received'])
  const getOrder = () => db.query('select public.start_course_order($1) as id', [otherCourse])
  let pending, retry
  await as(stranger, async () => {
    pending = (await getOrder()).rows[0].id
    await assert.rejects(close(pending, 'failed'), { code: '42501' })
    await close(pending, 'cancelled')
    await close(pending, 'cancelled')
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
