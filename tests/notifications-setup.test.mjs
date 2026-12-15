import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { displaySetting, groups, preview } from '../app/dashboard/courses/settings-groups.js'

const db = new PGlite()
const [admin, owner, learner, other] = Array.from({ length: 4 }, () => randomUUID())
const rows = (sql, ...args) => db.query(sql, args).then(result => result.rows)
const first = (...args) => rows(...args).then(result => result[0])
const insert = async (table, data) => {
  const fields = Object.keys(data)
  return (await first(`insert into public.${table} (${fields.join(',')})
    values (${fields.map((_, i) => '$' + (i + 1)).join(',')}) returning id`, ...Object.values(data))).id
}
let legacy, oldLesson
before(async () => {
  await applyLearningMigrations(db, async file => {
    if (!file.startsWith('202612120005')) return
    legacy = await insert('courses', { title: 'Existing course', status: 'published' })
    oldLesson = await insert('lessons', { course_id: legacy, title: 'Previous lesson', published: true })
  })
  for (const id of [admin, owner, learner, other]) {
    await rows('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', id, id + '@example.test')
  }
  await rows("update public.profiles set role='admin' where id=$1", admin)
  await rows("update public.profiles set role='super_admin' where id=$1", owner)
})
after(() => db.close())

async function as(user, task) {
  await db.exec('set role authenticated')
  try {
    await rows("select set_config('request.jwt.claim.sub',$1,false)", user)
    return await task()
  } finally {
    await db.exec("reset role; reset request.jwt.claim.sub")
  }
}

const notices = { notify_class: true, reminder_minutes: 30, notify_access: true, warning_days: 5,
  notify_lesson: true, notify_results: true, notify_certificate: true }
const schedule = { language: 'English', duration_minutes: 120, weekly_effort_hours: 2, lesson_order: 'free',
  lesson_release: 'all', join_window_minutes: 15, recording_access: 'access', enrolment_kind: 'open',
  access_mode: 'days', default_access_days: 90, after_expiry: 'read' }
const make = (extra = {}) => insert('courses', { title: 'Service operations', status: 'published', ...schedule,
  certificate_enabled: false, ...notices, ...extra })
const lesson = (course_id, extra = {}) => insert('lessons', { course_id, title: 'Incident review', published: true, ...extra })
const enrol = (course, user = learner, batch = null, expires = '30 days') => rows(`insert into public.course_enrolments
  (course_id,learner_id,granted_by,grant_reason,granted_at,expires_at,batch_id)
  values ($1,$2,$3,'Local verification',now()-interval '30 days',now()+$4::interval,$5)`, course, user, owner, expires, batch)
const refresh = (user = learner) => as(user, () => rows('select public.refresh_my_notifications()'))
const feed = (entity, kind, user = learner) => rows('select message,dedupe_key from public.learner_notifications where entity_id=$1 and kind=$2 and learner_id=$3', entity, kind, user)
const checklist = course => as(admin, () => rows('select * from public.course_setup_checklist($1)', course))
const problems = course => first('select public.course_setup_problems(c) as gaps from public.courses c where id=$1', course).then(r => r.gaps)
const get = course => first('select * from public.courses where id=$1', course)
const publish = course => as(admin, () => rows("update public.courses set status='published' where id=$1", course))

test('only the Super Admin can confirm a price and invalid tax rolls back the entire choice', async () => {
  const id = await as(admin, () => insert('courses', { title: 'Pricing exercise' }))
  const choose = (user, price, tax) => as(user, () => rows(
    "select public.choose_course_price($1,$2,false,null,null,$3,'Local test')", id, price, tax))
  await assert.rejects(choose(admin, 25000, 1800), /Super Admin/)
  await assert.rejects(choose(learner, null, 0), /Super Admin/)
  await assert.rejects(as(admin, () => rows('update public.courses set price_chosen_at=now() where id=$1', id)), /permission denied/)
  await assert.rejects(choose(owner, 25000, 10001), /Invalid tax/)
  const untouched = await get(id)
  assert.equal(untouched.price_chosen_at, null)
  assert.equal(untouched.price_paise, null)
  await choose(owner, null, 0)
  const { setupValues } = await import('../app/dashboard/courses/setup-fields.js')
  assert.equal(setupValues(await get(id), 'course').pricing, 'staff')
  await choose(owner, 25000, 1800)
  const paid = setupValues(await get(id), 'course')
  assert.deepEqual([paid.pricing, paid.price, paid.tax], ['paid', '250', '18'])
})

test('existing behaviour and lesson publication dates survive backfill, and legacy edits cannot add gaps', async () => {
  const c = await get(legacy)
  assert.deepEqual([c.notify_results, c.notify_certificate, c.notify_class, c.notify_access, c.notify_lesson],
    [true, true, false, false, false])
  assert.equal(c.default_access_days, 365)
  assert.equal((await first(`select l.published_at=r.recorded_at as matches from public.lessons l
    join public.lesson_revisions r on r.lesson_id=l.id where l.id=$1 and r.operation='INSERT'`, oldLesson)).matches, true)
  await as(admin, () => rows("update public.courses set title='Updated course' where id=$1", legacy))
  await assert.rejects(as(admin, () => rows('update public.courses set notify_access=null where id=$1', legacy)), /Access ending notice/)
  assert.equal((await get(legacy)).status, 'published')
})

test('all new course rules are null in the schema and creation action, with no prefilled access days', async () => {
  const course = await as(admin, () => insert('courses', { title: 'Blank course' }))
  const c = await get(course)
  const fields = Object.values(groups).flatMap(([, labels]) => Object.keys(labels))
  const schema = await rows("select column_name,column_default from information_schema.columns where table_schema='public' and table_name='courses'")
  for (const { column_name: name, column_default: preset } of schema) {
    if (!fields.includes(name) && !name.startsWith('certificate_') && !name.startsWith('notify_')) continue
    assert.ok(fields.includes(name), name)
    assert.equal(preset, null, name)
    assert.equal(c[name], null, name)
  }
  assert.equal(fields.length, 35)
  const source = await readFile(new URL('../app/dashboard/courses/actions.js', import.meta.url), 'utf8')
  const creation = source.slice(source.indexOf('export async function saveCourse('), source.indexOf('export async function saveCourseStep('))
  assert.match(creation, /const values = \{ title, summary, status, description, category, level,\s+prerequisites, outcomes, instructor, \.\.\.picture \}/)
  assert.match(creation, /client\.from\('courses'\)\.insert\(values\)/)
  assert.doesNotMatch(creation, new RegExp('\\b(' + fields.join('|') + ')\\b'))
  const items = await checklist(course)
  assert.equal(items.length, 16)
  assert.ok(items.every(row => row.applies && !row.done))
  assert.deepEqual(await problems(course), items.map(row => row.label))
  const { setupValues } = await import('../app/dashboard/courses/setup-fields.js')
  assert.equal(setupValues(c, 'course').default_access_days, '')
  assert.equal(setupValues(c, 'course').pricing, undefined)
})

test('all five choices block publication separately, with numeric windows enforced even outside the form', async () => {
  for (const field of Object.keys(notices).filter(k => k.startsWith('notify_'))) {
    const blank = { [field]: null }
    if (field === 'notify_class') blank.reminder_minutes = null
    if (field === 'notify_access') blank.warning_days = null
    const course = await make({ status: 'draft', ...blank })
    assert.equal((await problems(course)).length, 1)
    await assert.rejects(publish(course), { code: '22023' })
    await as(admin, () => rows(`update public.courses set ${field}=false where id=$1`, course))
    await publish(course)
    assert.ok((await first("select changes->'fields' as fields from public.staff_audit_log where subject_id=$1 and operation='UPDATE' and changes->'fields' ? $2", course, field)).fields.includes(field))
  }
  for (const invalid of [{ reminder_minutes: null }, { reminder_minutes: 4 }, { reminder_minutes: 1441 },
    { notify_class: false }, { warning_days: null }, { warning_days: 61 }, { warning_days: 0 }, { notify_access: false }]) {
    await assert.rejects(make(invalid), { code: '23514' })
  }
})

test('checklist matches the publish gate for open, batch and certificate courses and excludes optional quizzes', async () => {
  for (const overrides of [{}, { enrolment_kind: 'batches' }, { certificate_enabled: true, certificate_result_display: 'grade' }]) {
    const course = await make({ status: 'draft', ...overrides })
    const quiz = await insert('course_quizzes', { course_id: course, title: 'Draft check' })
    const items = await checklist(course)
    assert.deepEqual(items.filter(i => !i.done && i.area !== 'Quizzes').map(i => i.label), await problems(course))
    assert.deepEqual(items.filter(i => i.area === 'Quizzes').map(i => i.quiz_id), [quiz])
    if (overrides.certificate_enabled) assert.ok((await problems(course)).includes('Grade bands'))
    if (overrides.enrolment_kind) assert.deepEqual(await problems(course), ['At least one batch'])
    if (!Object.keys(overrides).length) await publish(course)
    await assert.rejects(as(learner, () => rows('select * from public.course_setup_checklist($1)', course)), { code: '42501' })
  }
})

test('class and lesson notices respect batches, access, concurrency, live windows and rescheduling', async () => {
  const course = await make({ enrolment_kind: 'batches' })
  const batch = async name => (await first(`insert into public.course_batches
    (course_id,name,starts_on,ends_on,enrol_opens_at,enrol_closes_at,class_days,class_starts,class_ends,waitlist)
    values ($1,$2,current_date+7,current_date+60,now()-interval '1 day',now()+interval '5 days','{1,3}','19:00','21:00',false)
    returning id`, course, name)).id
  const morning = await batch('Morning'), evening = await batch('Evening')
  await enrol(course, learner, morning)
  await enrol(course, other, morning, '-1 day')
  const addClass = async (batch_id, time, position) => lesson(course, { batch_id, position,
    meet_url: 'https://meet.google.com/aaa-bbbb-ccc', session_starts_at: new Date(Date.now()+time*60000),
    session_ends_at: new Date(Date.now()+120*60000) })
  const live = await addClass(morning, 20, 1), early = await addClass(morning, 60, 2), hidden = await addClass(evening, 15, 3)
  await as(learner, () => Promise.all(Array.from({ length: 5 }, () => rows('select public.refresh_my_notifications()'))))
  await refresh()
  assert.equal((await feed(live, 'class')).length, 1)
  assert.match((await feed(live, 'class'))[0].message, /starts at \d{1,2}:\d\d (am|pm) IST\./)
  assert.equal((await feed(early, 'class')).length, 0)
  assert.equal((await feed(hidden, 'class')).length, 0)
  assert.equal((await feed(hidden, 'lesson')).length, 0)
  assert.equal((await feed(live, 'lesson')).length, 1)
  await refresh(other)
  assert.equal((await feed(live, 'class', other)).length, 0)
  await rows("update public.lessons set session_starts_at=now()+interval '10 minutes' where id=$1", live)
  await refresh()
  assert.equal((await feed(live, 'class')).length, 2)
  await assert.rejects(refresh(admin), { code: '42501' })
})

test('lesson notices respect date, drip, sequence, seven days, activation time and enrolment start', async () => {
  const course = await make({ lesson_release: 'date' })
  await enrol(course)
  const later = await lesson(course, { release_at: new Date(Date.now()+86400000) })
  await refresh()
  assert.deepEqual(await feed(later, 'lesson'), [])
  await rows("update public.lessons set release_at=now()-interval '1 minute' where id=$1", later)
  await refresh()
  assert.equal((await feed(later, 'lesson')).length, 1)
  const drip = await make({ lesson_release: 'days' })
  await enrol(drip)
  const held = await lesson(drip, { release_after_days: 31 })
  await refresh()
  assert.deepEqual(await feed(held, 'lesson'), [])
  await rows("update public.lessons set release_after_days=30 where id=$1", held)
  await refresh()
  assert.equal((await feed(held, 'lesson')).length, 1)
  const older = await make()
  await enrol(older)
  const stale = await lesson(older)
  await rows("update public.courses set lesson_notices_since=now()-interval '20 days' where id=$1", older)
  await rows("update public.lessons set published_at=now()-interval '8 days' where id=$1", stale)
  const opted = await make({ notify_lesson: false })
  await enrol(opted)
  const prior = await lesson(opted)
  await rows('update public.courses set notify_lesson=true where id=$1', opted)
  const fresh = await make({ lesson_order: 'sequential' })
  const firstLesson = await lesson(fresh)
  await enrol(fresh)
  await rows('update public.course_enrolments set granted_at=now() where course_id=$1', fresh)
  const secondLesson = await lesson(fresh, { position: 2, published: false })
  await rows('update public.lessons set published=true where id=$1', secondLesson)
  await refresh()
  for (const id of [stale, prior, firstLesson, secondLesson]) assert.deepEqual(await feed(id, 'lesson'), [])
  await as(learner, () => rows('select public.record_lesson_progress($1,$2,true)', fresh, firstLesson))
  await refresh()
  assert.equal((await feed(secondLesson, 'lesson')).length, 1)
})

test('special materials notify only after separate approval', async () => {
  const course = await make()
  await enrol(course)
  const extra = await lesson(course, { published: false, is_special: true })
  await as(owner, () => rows("select public.set_special_lesson_commerce($1,$2,12300,30,'Sale terms')", course, extra))
  await rows('update public.lessons set published=true where id=$1', extra)
  await refresh()
  assert.deepEqual(await feed(extra, 'lesson'), [])
  const { id } = await as(learner, () => first('select public.start_checkout($1,$2,null) as id', course, extra))
  await as(owner, async () => {
    await rows("select public.record_dated_bank_event($1,'payment',12300,'NOTICE-PAID-410','Bank fixture',(now() at time zone 'Asia/Kolkata')::date,null)", id)
    await rows('select public.approve_paid_course($1)', id)
  })
  await refresh()
  assert.equal((await feed(extra, 'lesson')).length, 1)
})

test('expiry warnings are keyed by the entitlement end and never warn after expiry', async () => {
  const course = await make()
  await enrol(course)
  await refresh()
  assert.deepEqual(await feed(course, 'access'), [])
  for (const days of [2, 4, -1]) {
    await rows('update public.course_enrolments set expires_at=now()+make_interval(days=>$2) where course_id=$1', course, days)
    await refresh()
    await refresh()
  }
  const warnings = await feed(course, 'access')
  assert.equal(warnings.length, 2)
  assert.match(warnings[0].message, /ends on \d{1,2} \w{3} \d{4}, \d{1,2}:\d\d (am|pm) IST\./)
})

test('copy groups are independent, include every certificate field and use a new signature, leaving commerce and history alone', async () => {
  const source = await make({ title: 'Advanced skills', price_paise: null, free_enrolment: true,
    tax_basis_points: 0, instructor: 'Other teacher', certificate_enabled: true, certificate_lessons: 80,
    certificate_attendance: 50, certificate_quiz: 'none', certificate_issue: 'claim', certificate_valid_months: 12,
    certificate_show_hours: true, certificate_result_display: 'grade', certificate_grades: '[{"min":75,"label":"A"}]',
    certificate_note: 'Approved', certificate_signatory_title: 'Teacher', certificate_signatory_name: 'Asha' })
  const target = await insert('courses', { title: 'Target', instructor: 'Sam', price_paise: 90000, tax_basis_points: 500, summary: 'Own content' })
  const original = source + '/' + randomUUID() + '.png'
  const copy = target + '/' + randomUUID() + '.png'
  await rows('update public.courses set certificate_signature_path=$2 where id=$1', source, original)
  await rows("insert into storage.objects (bucket_id,name,owner_id) values ('certificate-media',$1,$3),('certificate-media',$2,$3)", original, copy, admin)
  await assert.rejects(rows('update public.courses set certificate_signature_path=$2 where id=$1', target, original), { code: '23505' })
  const from = await get(source)
  const initial = await get(target)
  const apply = (group, path = null, user = admin) => as(user, () =>
    rows('select public.copy_course_settings($1,$2,$3,$4)', target, source, [group], path))
  await assert.rejects(apply('schedule', null, learner), { code: '42501' })
  await assert.rejects(apply('commerce'), { code: '22023' })
  await assert.rejects(apply('certificate', original), { code: '22023' })
  await assert.rejects(apply('certificate', target + '/' + randomUUID() + '.png'), { code: '22023' })
  for (const group of ['schedule', 'notifications', 'certificate']) {
    const prior = await get(target)
    const path = group === 'certificate' ? copy : null
    if (group === 'schedule') {
      // Match PostgREST JSON numeric types (raw pg numeric columns arrive as strings).
      const json = id => first('select to_jsonb(c) as snapshot from public.courses c where id=$1', id).then(r => r.snapshot)
      const { expected } = preview(await json(source), await json(target), [group])
      await as(owner, () => rows('select public.confirm_course_settings($1,$2,$3,null,$4,$5)', target, source,
        [group], expected.expected_source, expected.expected_target))
      await assert.rejects(as(owner, () => rows('select public.confirm_course_settings($1,$2,$3,null,$4,$5)',
        target, source, [group], expected.expected_source, expected.expected_target)), { code: '40001' })
    } else await apply(group, path)
    const after = await get(target)
    for (const field of Object.keys(initial)) {
      if (field === 'lesson_notices_since') continue
      const incoming = field === 'certificate_signature_path' ? path : from[field]
      assert.deepEqual(after[field], Object.hasOwn(groups[group][1], field) ? incoming : prior[field], field)
    }
    const audit = await first("select changes from public.staff_audit_log where subject_id=$1 and resource='course_settings' order by recorded_at desc limit 1", target)
    assert.equal(audit.changes.state, 'Settings copied from Advanced skills')
    assert.deepEqual(audit.changes.groups, [group])
  }
  await as(admin, () => rows("delete from storage.objects where bucket_id='certificate-media' and name=$1", copy))
  assert.ok(await first('select name from storage.objects where name=$1', copy))
  assert.deepEqual(await problems(target), [])
  await publish(target)
  const blank = await insert('courses', { title: 'Unfinished' })
  await assert.rejects(as(admin, () => rows("select public.copy_course_settings($1,$2,'{schedule,certificate,notifications}',null)", target, blank)), /leave gaps/)
  assert.equal((await get(target)).language, 'English')
  assert.equal((await rows("select from public.staff_audit_log where resource='course_settings' and subject_id=$1", target)).length, 3)
  await rows("update public.courses set status='archived' where id=$1", source)
  await assert.rejects(apply('schedule'), { code: 'P0002' })
})

test('a batch and a future end date must be supplied on the target even after copying', async () => {
  const source = await make({ enrolment_kind: 'batches', access_mode: 'date', access_until: new Date(Date.now()-86400000) })
  const target = await make({ status: 'draft' })
  await as(admin, () => rows("select public.copy_course_settings($1,$2,'{schedule}',null)", target, source))
  assert.deepEqual(await problems(target), ['At least one batch', 'Access end date has passed'])
})

test('results, marking and certificate notices follow the course, while submission and extra-attempt receipts always arrive', async () => {
  for (const enabled of [true, false]) {
    const course = await make({ notify_results: enabled, notify_certificate: enabled, certificate_enabled: true,
      certificate_lessons: 0, certificate_attendance: 0, certificate_quiz: 'none', certificate_issue: 'claim' })
    await enrol(course)
    await lesson(course)
    const certificate = await as(learner, () => first('select public.issue_course_certificate($1) as id', course))
    assert.equal((await feed(certificate.id, 'certificate')).length, Number(enabled))
    const messages = async () => (await feed(course, 'assessment')).map(n => n.message).join(' ')
    for (const kind of ['release', 'submit', 'mark']) {
      const quiz = await insert('course_quizzes', { course_id: course, title: 'Review ' + kind,
        kind: 'graded', pass_mode: 'percent', pass_percent: 50, attempt_limit: 3, cooldown_minutes: 0, retake_after_pass: true,
        score_policy: 'highest', result_timing: kind === 'release' ? 'release' : 'submit', show_score: true, show_pass_fail: true,
        show_question_results: true, show_correct_answers: true, show_explanations: true, answer_reveal: 'immediately',
        navigation: 'free', shuffle_questions: false, shuffle_choices: false, question_selection: 'all', tab_warning: false,
        timed: false, negative_marking: false, partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true })
      const written = kind === 'mark'
      const question = await insert('quiz_questions', { quiz_id: quiz, prompt: 'What is an incident?', marks: 1, position: 1,
        kind: written ? 'short_text' : 'single', choices: written ? [] : ['Yes', 'No'], correct_choices: written ? [] : [1] })
      await rows('update public.course_quizzes set published=true where id=$1', quiz)
      const attempt = await as(learner, async () => {
        const { id } = await first('select public.start_quiz_attempt($1) as id', quiz)
        await rows('select public.save_quiz_answer($1,$2,$3,false)', id, question, JSON.stringify(written ? 'An interruption' : [1]))
        await rows('select public.submit_quiz_attempt($1)', id)
        return id
      })
      if (kind === 'release') {
        assert.match(await messages(), /submitted/)
        await as(admin, () => rows('select public.release_quiz_results($1)', quiz))
        assert.equal((await messages()).includes('are ready'), enabled)
      } else if (written) {
        assert.match(await messages(), /waiting to be marked/)
        await as(admin, () => rows('select public.grade_quiz_text_answer($1,$2,1,null)', attempt, question))
        assert.equal((await messages()).includes('have been marked'), enabled)
      } else {
        assert.equal((await messages()).includes('you passed'), enabled)
        await as(admin, () => rows('select public.grant_quiz_attempts($1,$2,2)', quiz, learner))
        assert.match(await messages(), /2 more attempts/)
      }
    }
  }
})

test('new-lesson notices ignore stale release dates and drip counts from other release modes', async () => {
  const future = new Date(Date.now() + 86400000)
  const past = new Date(Date.now() - 3600000)
  for (const [mode, release_at, release_after_days] of [['date', past, 60], ['days', future, 1], ['all', future, 60]]) {
    const course = await make({ lesson_release: mode })
    await enrol(course)
    const item = await lesson(course, { release_at, release_after_days })
    await refresh()
    await refresh()
    assert.equal((await feed(item, 'lesson')).length, 1, mode + ' should ignore the inactive delay')

    // A recently elapsed, inactive delay must not pull a much older lesson into the seven-day window.
    const old = await lesson(course, { position: 2,
      release_at: mode === 'date' ? null : past, release_after_days: mode === 'days' ? null : 29 })
    await rows("update public.courses set lesson_notices_since=now()-interval '20 days' where id=$1", course)
    await rows("update public.lessons set published_at=now()-interval '10 days' where id=$1", old)
    await refresh()
    assert.deepEqual(await feed(old, 'lesson'), [], mode)
  }
})

test('a certificate copy lets its copier retire only the displaced file and never an issued signature', async () => {
  const source = await make()
  for (const issued of [false, true]) {
    const target = await make({ certificate_enabled: true, certificate_lessons: 0, certificate_attendance: 0,
      certificate_quiz: 'none', certificate_issue: 'claim' })
    const old = target + '/' + randomUUID() + '.png'
    const otherUpload = target + '/' + randomUUID() + '.png'
    await rows("insert into storage.objects (bucket_id,name,owner_id) values ('certificate-media',$1,$3),('certificate-media',$2,$3)",
      old, otherUpload, owner)
    await rows('update public.courses set certificate_signature_path=$2 where id=$1', target, old)
    if (issued) {
      await enrol(target)
      await lesson(target)
      const certificate = await as(learner, () => first('select public.issue_course_certificate($1) as id', target))
      assert.equal((await first('select signature_path from public.course_certificates where id=$1', certificate.id)).signature_path, old)
    }
    const remove = file => rows("delete from storage.objects where bucket_id='certificate-media' and name=$1 returning name", file)
    const unused = async file => (await first('select public.unused_course_signature($1) as ok', file)).ok
    await as(admin, async () => {
      assert.equal(await unused(old), false)
      await rows("select public.copy_course_settings($1,$2,'{schedule}',null)", target, source)
      assert.deepEqual(await remove(old), [])
      await rows("select public.copy_course_settings($1,$2,'{certificate}',null)", target, source)
      assert.equal(await unused(old), !issued)
      assert.deepEqual(await remove(otherUpload), [])
      assert.deepEqual(await remove(old), issued ? [] : [{ name: old }])
    })
    assert.equal((await get(target)).certificate_signature_path, null)
    assert.equal((await rows('select name from storage.objects where name=$1', old)).length, Number(issued))
  }
})

test('copy preview uses course editor labels, exact mixed durations and India dates', () => {
  const labels = groups.schedule[1]
  assert.equal(labels.duration_minutes, 'Total hours')
  assert.equal(labels.join_window_minutes, 'When the Join button appears')
  assert.equal(displaySetting('duration_minutes', 600), '10 h')
  assert.equal(displaySetting('duration_minutes', 615), '10 h 15 min')
  assert.equal(displaySetting('duration_minutes', 45), '45 min')
  assert.equal(displaySetting('join_window_minutes', 15), '15 min before')
  assert.equal(displaySetting('join_window_minutes', 0), 'At the start of class')
  assert.equal(displaySetting('access_until', '2026-12-09T19:30:00Z'), '10 December 2026')
  assert.equal(displaySetting('certificate_valid_months', 0), 'Never expires')
  assert.equal(displaySetting('certificate_min_score', null), 'Not chosen')
  assert.equal(displaySetting('certificate_lessons', 80), '80%')
})
