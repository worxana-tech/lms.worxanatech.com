import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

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
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, storage to authenticated, anon;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text references storage.buckets(id), name text);
    alter table storage.objects enable row level security;
    grant select, insert, update on storage.objects to authenticated, anon;
  `)
  for (const file of ['202612090001_foundation.sql', '202612090002_courses.sql', '202612090003_payments.sql', '202612090004_assessments.sql', '202612090005_staff_audit.sql']) {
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

test('manual approval requires Super Admin, a verified learner, a published course and a reason', async () => {
  for (const user of [null, learner, admin]) await as(user, () => assert.rejects(grant(), { code: '42501' }))
  await as(owner, async () => {
    await assert.rejects(grant(course, 'pending@example.com'), { code: 'P0002' })
    await assert.rejects(grant(otherCourse), { code: '22023' })
    await assert.rejects(grant(course, 'learner@example.com', '  '), { code: '22023' })
    await grant(course, ' Learner@EXAMPLE.com ')
    await grant(course, 'learner@example.com', 'Duplicate approval')
  })
  assert.deepEqual((await db.query('select learner_id,granted_by,grant_reason from public.course_enrolments')).rows, [
    { learner_id: learner, granted_by: owner, grant_reason: 'Pilot access' },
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
    db.query('select public.record_bank_event($1,$2,$3,$4)', [order, kind, amount, reference])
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
