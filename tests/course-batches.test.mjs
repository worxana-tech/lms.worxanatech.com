import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { accessSummary, classDays, classTimes } from '../app/course-schedule.js'
import { scheduleChecklist } from '../app/dashboard/courses/schedule-rules.js'
import { batchStatus } from '../lib/checkout-messages.js'

const db = new PGlite()
const id = number => `00000000-0000-4000-9300-${String(number).padStart(12, '0')}`
const learners = [1, 2, 3, 4, 5].map(id)
const [first, second, third, fourth, fifth] = learners
const [admin, owner] = [8, 9].map(id)
let sequence = 100
const nextId = () => id(sequence++)

before(async () => {
  await applyLearningMigrations(db)
  for (const [index, user] of learners.entries()) {
    await db.query('insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now())', [user, `learner${index + 1}@example.com`])
  }
  for (const [user, email] of [[admin, 'admin'], [owner, 'owner']]) {
    await db.query('insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now())', [user, `${email}@example.com`])
  }
  await db.query("update public.profiles set role='admin' where id=$1", [admin])
  await db.query("update public.profiles set role='super_admin' where id=$1", [owner])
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

const schedule = {
  notify_class: false, notify_lesson: false, notify_access: false, notify_results: true, notify_certificate: true,
  language: 'English', duration_minutes: 600, weekly_effort_hours: 4, lesson_order: 'free', lesson_release: 'all',
  join_window_minutes: 15, recording_access: 'access', access_mode: 'days', default_access_days: 90, after_expiry: 'results',
  certificate_enabled: false, enrolment_kind: 'batches', free_enrolment: true,
}

async function makeCourse(title, overrides = {}) {
  const course = nextId()
  const settings = { ...schedule, ...overrides }
  const columns = Object.keys(settings)
  await db.query(`insert into public.courses (id,title,status,${columns.join(',')})
    values ($1,$2,'published',${columns.map((_, index) => '$' + (index + 3)).join(',')})`, [course, title, ...Object.values(settings)])
  return course
}

// A batch taking enrolments now, starting next week, Monday/Wednesday 7-9 pm IST.
async function makeBatch(course, overrides = {}) {
  const batch = nextId()
  const settings = {
    name: 'Evening batch', starts_on: "(now() at time zone 'Asia/Kolkata')::date + 7", ends_on: "(now() at time zone 'Asia/Kolkata')::date + 60",
    enrol_opens_at: "now() - interval '1 day'", enrol_closes_at: "now() + interval '5 days'", class_days: "'{1,3}'",
    class_starts: "'19:00'", class_ends: "'21:00'", seat_limit: 'null', waitlist: 'false', offer_hours: 'null', ...overrides,
  }
  if (!settings.name.startsWith("'")) settings.name = `'${settings.name}'`
  await db.query(`insert into public.course_batches (id,course_id,${Object.keys(settings).join(',')})
    values ($1,$2,${Object.values(settings).join(',')})`, [batch, course])
  return batch
}

const join = (learner, course, batch) => as(learner, () => db.query('select public.join_free_course($1,$2)', [course, batch]))
const options = (user, course) => as(user, () => db.query('select * from public.course_batch_options($1)', [course]).then(result => result.rows))
const notices = learner => db.query("select message from public.learner_notifications where learner_id=$1 and kind='batch' order by created_at,id", [learner])
  .then(result => result.rows.map(row => row.message))
const enrolment = (course, learner) => db.query('select batch_id,expires_at,revoked_at from public.course_enrolments where course_id=$1 and learner_id=$2', [course, learner])
  .then(result => result.rows[0])

test('a batch course cannot be published without a batch, and cannot switch to batches with open orders', async () => {
  let course
  await as(admin, async () => {
    ;({ rows: [{ id: course }] } = await db.query(`insert into public.courses (title,certificate_enabled,language,duration_minutes,
      weekly_effort_hours,lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,default_access_days,after_expiry,
      notify_class,notify_lesson,notify_access,notify_results,notify_certificate)
      values ('Batch rules',false,'English',600,4,'free','all',15,'access','days',90,'results',false,false,false,true,true) returning id`))
  })
  const issues = () => as(admin, () => db.query('select public.course_setup_issues($1) as issues', [course]).then(result => result.rows[0].issues))
  assert.deepEqual(await issues(), ['How learners join'])
  await as(admin, async () => {
    await db.query("update public.courses set enrolment_kind='batches' where id=$1", [course])
    await assert.rejects(db.query("update public.courses set access_mode='batch_end' where id=$1", [course]), { code: '23514' })
  })
  assert.deepEqual(await issues(), ['At least one batch'])
  await as(admin, async () => {
    await assert.rejects(db.query("update public.courses set status='published' where id=$1", [course]), { code: '22023', message: /At least one batch/ })
    // Staff manage batches directly; the database checks the dates and the waitlist settings.
    await assert.rejects(db.query(`insert into public.course_batches (course_id,name,starts_on,ends_on,enrol_opens_at,enrol_closes_at,class_days,class_starts,class_ends)
      values ($1,'Backwards','2027-02-01','2027-01-01',now(),now()+interval '1 day','{1}','19:00','21:00')`, [course]), { code: '23514' })
    await assert.rejects(db.query(`insert into public.course_batches (course_id,name,starts_on,ends_on,enrol_opens_at,enrol_closes_at,class_days,class_starts,class_ends,waitlist)
      values ($1,'No limit','2027-01-01','2027-02-01',now(),now()+interval '1 day','{1}','19:00','21:00',true)`, [course]), { code: '23514' })
    await db.query(`insert into public.course_batches (course_id,name,starts_on,ends_on,enrol_opens_at,enrol_closes_at,class_days,class_starts,class_ends)
      values ($1,'January','2027-01-04','2027-03-31',now(),now()+interval '10 days','{1,3,5}','19:00','21:00')`, [course])
    await db.query("update public.courses set access_mode='batch_end', access_after_end_days=30 where id=$1", [course])
    await db.query("update public.courses set status='published' where id=$1", [course])
  })
  const audit = await db.query("select count(*)::int as n from public.staff_audit_log where resource='course_batches' and actor_id=$1", [admin])
  assert.equal(audit.rows[0].n, 1)

  const open = await makeCourse('Open course, then batches', { enrolment_kind: 'open', free_enrolment: false, price_paise: 50000 })
  await as(first, () => db.query('select public.start_checkout($1)', [open]))
  await makeBatch(open)
  await as(admin, () => assert.rejects(db.query("update public.courses set enrolment_kind='batches' where id=$1", [open]),
    { code: '22023', message: /open orders/ }))
})

test('learners pick a batch, a full batch keeps a waitlist, and a freed seat is held for the next in line', async () => {
  const course = await makeCourse('Seats and waitlist')
  const batch = await makeBatch(course, { seat_limit: 2, waitlist: 'true', offer_hours: 2 })
  const later = await makeBatch(course, { name: 'Next month', enrol_opens_at: "now() + interval '20 days'", enrol_closes_at: "now() + interval '40 days'",
    starts_on: "(now() at time zone 'Asia/Kolkata')::date + 45", ends_on: "(now() at time zone 'Asia/Kolkata')::date + 90" })

  await assert.rejects(join(first, course, null), { code: '22023', message: 'Choose a batch' })
  await assert.rejects(join(first, course, later), { code: '22023', message: /not open/ })
  await join(first, course, batch)
  await join(second, course, batch)
  assert.equal((await enrolment(course, first)).batch_id, batch)
  await assert.rejects(join(third, course, batch), { code: '22023', message: 'This batch is full' })

  const seen = await options(third, course)
  assert.deepEqual(seen.map(row => [row.name, row.state, row.seats_left]), [['Evening batch', 'full', 0], ['Next month', 'upcoming', null]])
  assert.equal(seen[0].waitlist_count, null, 'learners do not see the waitlist size')

  await as(third, () => db.query('select public.join_batch_waitlist($1)', [batch]))
  await as(fourth, () => db.query('select public.join_batch_waitlist($1)', [batch]))
  await assert.rejects(as(first, () => db.query('select public.join_batch_waitlist($1)', [batch])), { code: '22023', message: /already have access/ })
  assert.deepEqual((await options(fourth, course))[0].mine, 'waitlisted')
  assert.equal((await options(fourth, course))[0].my_position, 2)
  assert.equal((await options(admin, course))[0].waitlist_count, 2)

  // A learner leaves: the seat is held for the first person on the waitlist, not the second.
  await as(owner, () => db.query("select public.revoke_course_access($1,$2,'Moved to another course')", [course, first]))
  const offered = await options(third, course)
  assert.equal(offered[0].mine, 'offered')
  assert.ok(new Date(offered[0].offer_expires_at) > new Date())
  assert.match((await notices(third))[0], /^A seat is open for you in Evening batch\. Enrol by .+ IST to keep it\.$/)
  assert.equal((await options(fourth, course))[0].my_position, 1)
  await assert.rejects(join(fifth, course, batch), { message: 'This batch is full' })
  await join(third, course, batch)
  assert.equal((await db.query('select count(*)::int as n from public.batch_waitlist where learner_id=$1', [third])).rows[0].n, 0)

  // A hold that runs out passes to the next learner, and the first one is told.
  await as(owner, () => db.query("select public.revoke_course_access($1,$2,'Left the batch')", [course, second]))
  await options(fifth, course)
  assert.equal((await options(fourth, course))[0].mine, 'offered')
  await as(fifth, () => db.query('select public.join_batch_waitlist($1)', [batch]))
  await db.query("update public.batch_waitlist set offer_expires_at=now()-interval '1 minute' where learner_id=$1", [fourth])
  await options(admin, course)
  assert.deepEqual(await notices(fourth), [(await notices(fourth))[0], 'The seat held for you in Evening batch has been released.'])
  assert.equal((await options(fifth, course))[0].mine, 'offered')

  // Leaving the waitlist releases the hold straight away.
  await as(fifth, () => db.query('select public.leave_batch_waitlist($1)', [batch]))
  assert.equal((await options(admin, course))[0].seats_left, 1)
})

test('a paid batch order holds its seat until it is approved or closed', async () => {
  const course = await makeCourse('Paid batches', { free_enrolment: false, price_paise: 100000 })
  const batch = await makeBatch(course, { seat_limit: 1 })
  await assert.rejects(as(first, () => db.query('select public.start_checkout($1)', [course])), { message: 'Choose a batch' })
  const { rows: [{ start_checkout: order }] } = await as(first, () => db.query('select public.start_checkout($1,null,null,$2)', [course, batch]))
  assert.equal((await db.query('select batch_id from public.course_orders where id=$1', [order])).rows[0].batch_id, batch)
  // Coming back to the open order keeps the batch without choosing it again.
  assert.equal((await as(first, () => db.query('select public.start_checkout($1)', [course]))).rows[0].start_checkout, order)
  await assert.rejects(as(second, () => db.query('select public.start_checkout($1,null,null,$2)', [course, batch])), { message: 'This batch is full' })

  await db.query("update public.course_orders set status='cancelled',closed_at=now(),close_reason='Learner cancelled' where id=$1", [order])
  const { rows: [{ start_checkout: next }] } = await as(second, () => db.query('select public.start_checkout($1,null,null,$2)', [course, batch]))
  const { rows: [entry] } = await db.query('select * from public.course_orders where id=$1', [next])
  await db.query("update public.course_orders set status='paid',paid_at=now() where id=$1", [next])
  await db.query("select public.fulfil_course_order(o,$2,'Paid') from public.course_orders o where o.id=$1", [entry.id, owner])
  assert.equal((await enrolment(course, second)).batch_id, batch)
})

test('access can run until the batch ends plus some days, and moves with the learner', async () => {
  const course = await makeCourse('Batch end access', { access_mode: 'batch_end', access_after_end_days: 30 })
  const early = await makeBatch(course, { name: 'Early', starts_on: "'2027-01-04'", ends_on: "'2027-03-31'", enrol_closes_at: "'2027-01-10T00:00:00+05:30'" })
  const late = await makeBatch(course, { name: 'Late', starts_on: "'2027-04-05'", ends_on: "'2027-06-30'", enrol_closes_at: "'2027-04-10T00:00:00+05:30'" })
  await join(first, course, early)
  assert.equal((await enrolment(course, first)).expires_at.toISOString(), '2027-04-30T18:30:00.000Z')
  await assert.rejects(as(first, () => db.query("select public.move_enrolment_batch($1,$2,$3,'Prefers later')", [course, first, late])), { code: '42501' })
  await as(admin, () => db.query("select public.move_enrolment_batch($1,$2,$3,'Prefers later')", [course, first, late]))
  const moved = await enrolment(course, first)
  assert.equal(moved.batch_id, late)
  assert.equal(moved.expires_at.toISOString(), '2027-07-30T18:30:00.000Z')

  // Super Admin grants in batch courses name the batch.
  await assert.rejects(as(owner, () => db.query("select public.grant_course_access($1,'learner2@example.com','Scholarship')", [course])),
    { message: 'Choose a batch' })
  await as(owner, () => db.query("select public.grant_course_access($1,'learner2@example.com','Scholarship',$2)", [course, early]))
  assert.equal((await enrolment(course, second)).batch_id, early)
})

test('lessons that belong to one batch are only part of that batch', async () => {
  const course = await makeCourse('Batch lessons', { lesson_order: 'sequential' })
  const [morning, evening] = [await makeBatch(course, { name: 'Morning' }), await makeBatch(course, { name: 'Evening' })]
  const shared = nextId(), morningClass = nextId(), eveningClass = nextId(), wrapUp = nextId()
  await db.query(`insert into public.lessons (id,course_id,title,position,published,batch_id,meet_url,session_starts_at,session_ends_at) values
    ($1,$5,'Shared notes',1,true,null,null,null,null),
    ($2,$5,'Live class (morning)',2,true,$6,'https://meet.google.com/aaa-bbbb-ccc',now()-interval '2 hours',now()-interval '1 hour'),
    ($3,$5,'Live class (evening)',3,true,$7,'https://meet.google.com/ddd-eeee-fff',now()-interval '2 hours',now()-interval '1 hour'),
    ($4,$5,'Wrap-up',4,true,null,null,null,null)`, [shared, morningClass, eveningClass, wrapUp, course, morning, evening])
  await assert.rejects(db.query("update public.lessons set is_special=true where id=$1", [morningClass]), { code: '23514' })
  await join(first, course, morning)
  await join(second, course, evening)

  await as(first, async () => {
    const outline = (await db.query('select id from public.learner_lesson_outline($1)', [course])).rows.map(row => row.id)
    assert.deepEqual(outline, [shared, morningClass, wrapUp])
    assert.equal((await db.query('select public.has_lesson_access($1,$2) as ok', [course, eveningClass])).rows[0].ok, false)
    assert.equal((await db.query('select count(*)::int as n from public.lessons where id=$1', [eveningClass])).rows[0].n, 0)
    await db.query('select public.record_lesson_progress($1,$2,true)', [course, shared])
    await db.query('select public.record_lesson_progress($1,$2,true)', [course, morningClass])
    // The evening class does not hold the wrap-up back for a morning learner.
    assert.equal((await db.query('select public.has_lesson_access($1,$2) as ok', [course, wrapUp])).rows[0].ok, true)
    const overview = (await db.query('select total_lessons,completed_lessons from public.learner_course_overview() where course_id=$1', [course])).rows[0]
    assert.deepEqual([Number(overview.total_lessons), Number(overview.completed_lessons)], [3, 2])
  })
  assert.deepEqual((await db.query('select public.learner_lessons_done($1,$2) as done', [course, first])).rows[0].done, { total: 3, done: 2 })
  // Attendance counts learners enrolled before the class started.
  await db.query("update public.course_enrolments set granted_at=now()-interval '3 hours' where course_id=$1", [course])
  const roster = await as(admin, () => db.query('select learner_id from public.course_attendance_roster($1,$2)', [course, eveningClass]))
  assert.deepEqual(roster.rows.map(row => row.learner_id), [second])
  await as(admin, () => assert.rejects(db.query('select public.set_meet_attendance($1,$2,$3,true)', [course, eveningClass, first]),
    { message: /session access/ }))
})

test('batch details read naturally on the course page', () => {
  assert.equal(classDays([1, 3, 5]), 'Mon, Wed, Fri')
  assert.equal(classDays([5, 4, 3, 2, 1]), 'Mon to Fri')
  assert.equal(classDays([6, 7]), 'Sat and Sun')
  assert.equal(classTimes('19:00:00', '21:00:00'), '7:00–9:00 pm IST')
  assert.equal(classTimes('10:30:00', '13:00:00'), '10:30 am–1:00 pm IST')
  assert.equal(accessSummary({ access_mode: 'batch_end', access_after_end_days: 30 }), 'Access until 30 days after your batch ends')
  assert.equal(accessSummary({ access_mode: 'batch_end', access_after_end_days: 0 }), 'Access until your batch ends')
  const labels = course => scheduleChecklist(course, Date.now(), 0).filter(item => !item.done).map(item => item.label)
  assert.ok(labels({ enrolment_kind: 'batches' }).includes('At least one batch'))
  assert.ok(!labels({ enrolment_kind: 'open' }).includes('At least one batch'))
  assert.equal(batchStatus('This batch is full'), 'batch-full')
  assert.equal(batchStatus('Choose a batch that is open for enrolment'), 'batch-closed')
  assert.equal(batchStatus('Something else'), null)
})
