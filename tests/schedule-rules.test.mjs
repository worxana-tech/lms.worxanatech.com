import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { accessSummary } from '../app/course-schedule.js'
import { joinState, recordingUntil } from '../lib/live-session.js'

const db = new PGlite()
const id = number => `00000000-0000-4000-9200-${String(number).padStart(12, '0')}`
const [learner, admin, owner] = [1, 2, 3].map(id)
let sequence = 100
const nextId = () => id(sequence++)

before(async () => {
  await applyLearningMigrations(db, async file => {
    if (!file.startsWith('202612120006')) return
    await db.query(`insert into public.courses
      (id,title,access_mode,default_access_days,access_until,enrolment_kind,access_after_end_days)
      values ($1,'Date course','date',365,'2030-12-09T19:30:00Z','open',null),
        ($2,'Batch course','batch_end',365,null,'batches',3),
        ($3,'Days course','days',60,null,'open',null)`, [id(61), id(62), id(63)])
  })
  for (const [user, email] of [[learner, 'learner'], [admin, 'admin'], [owner, 'owner']]) {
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
  join_window_minutes: 15, recording_access: 'access', access_mode: 'days', default_access_days: 90, after_expiry: 'results', enrolment_kind: 'open',
  certificate_enabled: false,
}

// A published course with three lessons, inserted directly as a seed would.
async function makeCourse(title, overrides = {}) {
  const course = nextId(), lessons = [nextId(), nextId(), nextId()]
  const settings = { ...schedule, ...overrides }
  const columns = Object.keys(settings)
  await db.query(`insert into public.courses (id,title,status,${columns.join(',')})
    values ($1,$2,'published',${columns.map((_, index) => '$' + (index + 3)).join(',')})`, [course, title, ...Object.values(settings)])
  for (const [index, lesson] of lessons.entries()) {
    await db.query('insert into public.lessons (id,course_id,title,position,published) values ($1,$2,$3,$4,true)',
      [lesson, course, `Lesson ${index + 1}`, index + 1])
  }
  return { course, lessons }
}

const enrol = course => as(owner, () => db.query("select public.grant_course_access($1,'learner@example.com','Schedule tests')", [course]))
const outline = course => db.query('select id,held,available_at from public.learner_lesson_outline($1)', [course]).then(result => result.rows)
const canOpen = (course, lesson) => db.query('select public.has_lesson_access($1,$2) as ok', [course, lesson]).then(result => result.rows[0].ok)
const complete = (course, lesson) => db.query('select public.record_lesson_progress($1,$2,true)', [course, lesson])
const issues = course => as(admin, () => db.query('select public.course_setup_issues($1) as issues', [course]).then(result => result.rows[0].issues))

test('a new course cannot be published until every schedule rule is chosen, and live courses cannot lose one', async () => {
  let course
  await as(admin, async () => {
    ;({ rows: [{ id: course }] } = await db.query("insert into public.courses (title,certificate_enabled,notify_class,notify_lesson,notify_access,notify_results,notify_certificate) values ('Blank schedule',false,false,false,false,true,true) returning id"))
  })
  assert.deepEqual(await issues(course), ['Course language', 'Total hours', 'Weekly effort', 'Lesson order', 'How lessons are released',
    'When the Join button appears', 'How long recordings stay available', 'How learners join', 'Access period',
    'What learners keep after access ends'])
  await as(admin, async () => {
    await assert.rejects(db.query("update public.courses set status='published' where id=$1", [course]), { code: '22023', message: /Course language/ })
    await assert.rejects(db.query("update public.courses set recording_access='days' where id=$1", [course]), { code: '23514' })
    await assert.rejects(db.query("update public.courses set access_mode='date' where id=$1", [course]), { code: '23514' })
    await db.query(`update public.courses set language='Telugu and English', duration_minutes=1200, weekly_effort_hours=6,
      lesson_order='sequential', lesson_release='days', join_window_minutes=10, recording_access='days', recording_days=14,
      access_mode='date', access_until=now()-interval '1 day', after_expiry='read', enrolment_kind='open' where id=$1`, [course])
  })
  assert.deepEqual(await issues(course), ['Access end date has passed'])
  await as(admin, async () => {
    await db.query("update public.courses set access_until=now()+interval '120 days' where id=$1", [course])
    await db.query("update public.courses set status='published' where id=$1", [course])
    await assert.rejects(db.query('update public.courses set join_window_minutes=null where id=$1', [course]), { code: '22023' })
  })

  // A course published before these rules existed can still be edited while its gaps stay open.
  const { course: legacy } = await makeCourse('Older course', { language: null, weekly_effort_hours: null, join_window_minutes: null })
  await as(admin, () => db.query("update public.courses set summary='Updated summary' where id=$1", [legacy]))
  await as(admin, () => assert.rejects(db.query('update public.courses set lesson_order=null where id=$1', [legacy]), { code: '22023' }))
})

test('the access period is a number of days or a fixed date, and a passed date stops new enrolments', async () => {
  const { course: days } = await makeCourse('Ninety days')
  await enrol(days)
  const { rows: [byDays] } = await db.query("select round(extract(epoch from expires_at-granted_at)/86400) as days from public.course_enrolments where course_id=$1", [days])
  assert.equal(Number(byDays.days), 90)

  const until = new Date(Date.now() + 40 * 86400000).toISOString()
  const { course: fixed } = await makeCourse('Fixed date', { access_mode: 'date', access_until: until })
  await enrol(fixed)
  const { rows: [byDate] } = await db.query('select expires_at from public.course_enrolments where course_id=$1', [fixed])
  assert.equal(byDate.expires_at.toISOString(), until)

  await db.query("update public.courses set access_until=now()-interval '1 hour' where id=$1", [fixed])
  await db.query('delete from public.course_enrolments where course_id=$1', [fixed])
  await assert.rejects(enrol(fixed), { code: '22023', message: /access period for this course has already ended/ })

  // The price form leaves the access period alone; only the Schedule tab changes it now.
  await as(owner, () => db.query("select public.set_course_commerce($1,null,true,null,null,null,'Free course')", [days]))
  assert.equal((await db.query('select default_access_days from public.courses where id=$1', [days])).rows[0].default_access_days, 90)
})

test('sequential order opens each lesson only after the previous one is complete', async () => {
  const { course, lessons: [first, second, third] } = await makeCourse('In order', { lesson_order: 'sequential' })
  await enrol(course)
  await as(learner, async () => {
    assert.deepEqual((await outline(course)).map(row => row.held), [null, 'order', 'order'])
    assert.equal(await canOpen(course, second), false)
    assert.equal((await db.query('select id from public.lessons where id=$1', [second])).rows.length, 0, 'held lessons stay hidden')
    await assert.rejects(complete(course, second), { code: '42501' })
    await complete(course, first)
    assert.deepEqual((await outline(course)).map(row => row.held), [null, null, 'order'])
    assert.equal(await canOpen(course, second), true)
    await complete(course, second)
    assert.equal(await canOpen(course, third), true)
  })
})

test('lessons release on a set date, or a set number of days after the learner enrols', async () => {
  const later = new Date(Date.now() + 3 * 86400000).toISOString()
  const { course: dated, lessons: [, second] } = await makeCourse('Dated release', { lesson_release: 'date' })
  await db.query('update public.lessons set release_at=$2 where id=$1', [second, later])
  await enrol(dated)
  await as(learner, async () => {
    const rows = await outline(dated)
    assert.equal(rows[1].held, 'release')
    assert.equal(rows[1].available_at.toISOString(), later)
    assert.equal(await canOpen(dated, second), false)
  })
  await db.query("update public.lessons set release_at=now()-interval '1 minute' where id=$1", [second])
  await as(learner, async () => assert.equal(await canOpen(dated, second), true))

  const { course: relative, lessons: [, , third] } = await makeCourse('Relative release', { lesson_release: 'days' })
  await db.query('update public.lessons set release_after_days=7 where id=$1', [third])
  await enrol(relative)
  await as(learner, async () => assert.equal((await outline(relative))[2].held, 'release'))
  await db.query("update public.course_enrolments set granted_at=now()-interval '8 days' where course_id=$1", [relative])
  await as(learner, async () => assert.equal((await outline(relative))[2].held, null))

  // Once the course is set to release everything at once, per-lesson dates no longer hold anything back.
  await db.query("update public.lessons set release_at=now()+interval '9 days' where id=$1", [second])
  await db.query("update public.courses set lesson_release='all' where id=$1", [dated])
  await as(learner, async () => assert.equal(await canOpen(dated, second), true))
})

test('recordings of live sessions stay available for the set number of days after the session', async () => {
  const { course, lessons: [recent, old] } = await makeCourse('Recorded classes', { recording_access: 'days', recording_days: 2 })
  await db.query(`update public.lessons set drive_url='https://drive.google.com/file/d/recent/view', meet_url='https://meet.google.com/a',
    session_starts_at=now()-interval '25 hours', session_ends_at=now()-interval '24 hours' where id=$1`, [recent])
  await db.query(`update public.lessons set drive_url='https://drive.google.com/file/d/old/view', meet_url='https://meet.google.com/b',
    session_starts_at=now()-interval '73 hours', session_ends_at=now()-interval '72 hours' where id=$1`, [old])
  await enrol(course)
  const recording = lesson => db.query('select public.read_lesson_recording($1,$2) as url', [course, lesson]).then(result => result.rows[0].url)
  await as(learner, async () => {
    assert.equal(await recording(recent), 'https://drive.google.com/file/d/recent/view')
    assert.equal(await recording(old), null)
  })
  await db.query("update public.courses set recording_access='access' where id=$1", [course])
  await as(learner, async () => assert.equal(await recording(old), 'https://drive.google.com/file/d/old/view'))

  // A recording shared through restricted Drive access is listed for removal once its window passes.
  await as(admin, () => db.query('select public.confirm_restricted_drive($1,$2,$3)', [course, old, 'https://drive.google.com/file/d/old/view']))
  const removals = () => as(owner, () => db.query('select end_reason from public.drive_sharing_to_remove() where learner_id=$1 and lesson_id=$2',
    [learner, old]).then(result => result.rows.map(row => row.end_reason)))
  assert.deepEqual(await removals(), [])
  await db.query("update public.courses set recording_access='days' where id=$1", [course])
  assert.deepEqual(await removals(), ['Recording window ended'])
})

test('after access ends, learners keep read-only lessons only when the course allows it', async () => {
  const { course, lessons: [first, second] } = await makeCourse('Read afterwards', { after_expiry: 'read', lesson_release: 'date' })
  await db.query("update public.lessons set release_at=now()+interval '5 days' where id=$1", [second])
  await db.query("update public.lessons set has_handout=true, meet_url='https://meet.google.com/live' where id=$1", [first])
  await enrol(course)
  await db.query("update public.course_enrolments set expires_at=now()-interval '1 day' where course_id=$1", [course])
  await as(learner, async () => {
    assert.equal((await db.query('select public.has_course_access($1) as ok', [course])).rows[0].ok, false)
    assert.equal((await db.query('select public.course_read_only($1) as ok', [course])).rows[0].ok, true)
    assert.equal((await db.query('select public.has_lesson_read_access($1,$2) as ok', [course, first])).rows[0].ok, true)
    assert.equal((await db.query('select public.has_lesson_read_access($1,$2) as ok', [course, second])).rows[0].ok, false,
      'lessons released after access ended stay closed')
    assert.equal((await db.query('select title from public.lessons where id=$1', [first])).rows[0].title, 'Lesson 1')
    assert.deepEqual((await outline(course)).map(row => row.held), [null, 'release', null])
    await assert.rejects(complete(course, first), { code: '42501' })
  })
  await db.query("update public.courses set after_expiry='results' where id=$1", [course])
  await as(learner, async () => {
    assert.equal((await db.query('select id from public.lessons where id=$1', [first])).rows.length, 0)
    assert.equal((await outline(course)).length, 0)
  })
})

test('staff must give live sessions an end time', async () => {
  const { course, lessons: [first] } = await makeCourse('Live classes')
  await as(admin, async () => {
    await assert.rejects(db.query(`update public.lessons set meet_url='https://meet.google.com/x', session_starts_at=now()+interval '1 day'
      where id=$1`, [first]), { code: '22023', message: /needs an end time/ })
    await db.query(`update public.lessons set meet_url='https://meet.google.com/x', session_starts_at=now()+interval '1 day',
      session_ends_at=now()+interval '25 hours' where id=$1`, [first])
    await db.query("update public.lessons set title='Renamed live class' where id=$1", [first])
  })
  assert.equal((await db.query('select title from public.lessons where id=$1', [first])).rows[0].title, 'Renamed live class')
  assert.ok(course)
})

test('the Join button opens the set minutes before the class and closes when it ends', () => {
  const start = Date.parse('2026-12-20T10:00:00+05:30'), end = Date.parse('2026-12-20T11:30:00+05:30')
  const at = time => Date.parse(`2026-12-20T${time}+05:30`)
  const state = now => joinState({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), windowMinutes: 15, now })
  assert.equal(state(at('09:44:59')).state, 'early')
  assert.equal(state(at('09:44:59')).opensAt, at('09:45:00'))
  assert.equal(state(at('09:45:00')).state, 'open')
  assert.equal(state(at('11:29:59')).state, 'open')
  assert.equal(state(at('11:30:00')).state, 'ended')
  // Courses published before the rule existed keep the link visible, as before.
  assert.equal(joinState({ startsAt: new Date(start).toISOString(), windowMinutes: null, now: at('08:00:00') }).state, 'open')
  // Older sessions without an end time are treated as one hour long.
  assert.equal(joinState({ startsAt: new Date(start).toISOString(), windowMinutes: 0, now: at('11:00:00') }).state, 'ended')
  assert.equal(recordingUntil({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() },
    { recording_access: 'days', recording_days: 3 }), end + 3 * 86400000)
  assert.equal(recordingUntil({ startsAt: new Date(start).toISOString() }, { recording_access: 'access', recording_days: null }), null)
})

test('006 removes obsolete access days only from fixed and batch courses, without auditing the backfill', async () => {
  const ids = [id(61), id(62), id(63)]
  const { rows } = await db.query('select * from public.courses where id=any($1) order by id', [ids])
  assert.deepEqual(rows.map(row => row.default_access_days), [null, null, 60])
  assert.deepEqual(rows.map(accessSummary), ['Access until 10 December 2030', 'Access until 3 days after your batch ends', '2 months of access'])
  const audit = await db.query("select from public.staff_audit_log where subject_id=any($1) and operation='UPDATE'", [ids])
  assert.equal(audit.rows.length, 0)
})
