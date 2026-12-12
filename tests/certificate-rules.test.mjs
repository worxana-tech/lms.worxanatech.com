import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'

const db = new PGlite()
const id = number => `00000000-0000-4000-9100-${String(number).padStart(12, '0')}`
const [learner, other, admin, owner] = [1, 2, 3, 4].map(id)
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

const certificateRules = {
  default_access_days: 365, notify_class: false, notify_lesson: false, notify_access: false, notify_results: true, notify_certificate: true,
  certificate_enabled: true, certificate_lessons: 100, certificate_attendance: 0, certificate_quiz: 'none', certificate_min_score: 0,
  certificate_issue: 'claim', certificate_valid_months: 0, certificate_result_display: 'none', certificate_show_hours: false,
}

// A published course with one lesson and the learner enrolled. Inserted directly, as a migration or seed would.
async function makeCourse(title, overrides = {}, { enrol = [learner] } = {}) {
  const course = nextId(), lesson = nextId()
  const settings = { ...certificateRules, ...overrides }
  const columns = Object.keys(settings)
  await db.query(`insert into public.courses (id,title,status,${columns.join(',')})
    values ($1,$2,'published',${columns.map((_, index) => '$' + (index + 3)).join(',')})`,
  [course, title, ...columns.map(column => typeof settings[column] === 'object' && settings[column] !== null
    ? JSON.stringify(settings[column]) : settings[column])])
  await db.query("insert into public.lessons (id,course_id,title,published) values ($1,$2,'Only lesson',true)", [lesson, course])
  await as(owner, async () => {
    for (const user of enrol) {
      await db.query("select public.grant_course_access($1,$2,'Certificate tests')", [course, user === learner ? 'learner@example.com' : 'other@example.com'])
    }
  })
  return { course, lesson }
}

const quizRules = {
  kind: 'graded', pass_mode: 'percent', pass_percent: 50, attempt_limit: 5, cooldown_minutes: 0, retake_after_pass: true,
  score_policy: 'highest', result_timing: 'submit', show_score: true, show_pass_fail: true, show_question_results: true,
  show_correct_answers: true, show_explanations: true, answer_reveal: 'immediately', navigation: 'free',
  shuffle_questions: false, shuffle_choices: false, question_selection: 'all', tab_warning: false, timed: false,
  negative_marking: false, partial_marks: false, availability: 'always', prerequisite: 'none', show_rules: true,
}

// Two single-choice questions worth one mark each; the right answer is always choice 1.
async function makeQuiz(course, title, overrides = {}, final = false) {
  const settings = { ...quizRules, ...overrides }
  const columns = Object.keys(settings)
  const { rows: [quiz] } = await db.query(
    `insert into public.course_quizzes (course_id,title,is_final,${columns.join(',')})
     values ($1,$2,$3,${columns.map((_, index) => '$' + (index + 4)).join(',')}) returning id`,
    [course, title, final, ...Object.values(settings)])
  const questions = [nextId(), nextId()]
  for (const [index, question] of questions.entries()) {
    await db.query(`insert into public.quiz_questions (id,quiz_id,prompt,kind,choices,correct_choices,marks,position)
      values ($1,$2,$3,'single',$4,$5,1,$6)`, [question, quiz.id, `Question ${index + 1}`, ['Right', 'Wrong'], [1], index + 1])
  }
  await db.query('update public.course_quizzes set published=true where id=$1', [quiz.id])
  return { quiz: quiz.id, questions }
}

// Answers the given number of questions correctly and the rest wrongly.
async function takeQuiz({ quiz, questions }, correct) {
  const sitting = (await db.query('select public.start_quiz_attempt($1) as id', [quiz])).rows[0].id
  for (const [index, question] of questions.entries()) {
    await db.query('select public.save_quiz_answer($1,$2,$3,false)', [sitting, question, JSON.stringify([index < correct ? 1 : 2])])
  }
  await db.query('select public.submit_quiz_attempt($1)', [sitting])
}

const complete = (course, lesson) => db.query('select public.record_lesson_progress($1,$2,true)', [course, lesson])
const status = course => db.query('select public.learner_certificate_status($1) as status', [course]).then(result => result.rows[0].status)
const claim = course => db.query('select public.issue_course_certificate($1) as id', [course]).then(result => result.rows[0].id)
const certificateOf = async (course, user = learner) =>
  (await db.query('select * from public.course_certificates where course_id=$1 and learner_id=$2 and revoked_at is null', [course, user])).rows[0]

test('a new course cannot be published until an admin chooses its certificate rules', async () => {
  let created
  await as(admin, async () => {
    ;({ rows: [created] } = await db.query("insert into public.courses (title,duration_minutes) values ('Blank course',120) returning id, certificate_enabled, certificate_lessons, certificate_quiz, certificate_attendance"))
    assert.deepEqual({ ...created, id: null }, { id: null, certificate_enabled: null, certificate_lessons: null, certificate_quiz: null, certificate_attendance: null })
    const issues = () => db.query('select public.course_setup_issues($1) as issues', [created.id]).then(result => result.rows[0].issues)
    await db.query(`update public.courses set language='English', weekly_effort_hours=4, lesson_order='free', lesson_release='all',
      join_window_minutes=15, recording_access='access', access_mode='days', after_expiry='results', enrolment_kind='open', default_access_days=365,
      notify_class=false, notify_lesson=false, notify_access=false, notify_results=true, notify_certificate=true where id=$1`, [created.id])
    assert.deepEqual(await issues(), ['Whether the course awards a certificate'])
    await assert.rejects(db.query("update public.courses set status='published' where id=$1", [created.id]),
      { code: '22023', message: /Whether the course awards a certificate/ })

    await db.query('update public.courses set certificate_enabled=true where id=$1', [created.id])
    assert.deepEqual(await issues(), ['Lessons needed for the certificate', 'Live sessions needed for the certificate',
      'Quizzes needed for the certificate', 'How certificates are issued', 'When certificates expire',
      'Score or grade on the certificate', 'Course hours on the certificate'])
    await assert.rejects(db.query("update public.courses set certificate_quiz='final' where id=$1", [created.id]), { code: '23514' })
    await db.query(`update public.courses set certificate_lessons=80, certificate_attendance=0, certificate_quiz='required',
      certificate_issue='approve', certificate_valid_months=24, certificate_result_display='grade', certificate_show_hours=true where id=$1`, [created.id])
    assert.deepEqual(await issues(), ['Minimum certificate score', 'Grade bands'])
    await assert.rejects(db.query(`update public.courses set certificate_grades='[{"label":"Merit","min":70},{"label":"Also merit","min":70}]' where id=$1`, [created.id]),
      { code: '22023' })
    await assert.rejects(db.query(`update public.courses set certificate_grades='[{"label":"","min":70}]' where id=$1`, [created.id]), { code: '22023' })
    await db.query(`update public.courses set certificate_min_score=0, certificate_grades='[{"label":"Distinction","min":85},{"label":"Pass","min":0}]' where id=$1`, [created.id])
    assert.deepEqual(await issues(), [])
    await db.query("update public.courses set status='published' where id=$1", [created.id])

    // Clearing a rule on a published course is refused too.
    await assert.rejects(db.query('update public.courses set certificate_issue=null where id=$1', [created.id]), { code: '22023' })
    await db.query("update public.courses set certificate_enabled=false, certificate_issue=null where id=$1", [created.id])

    // A course that awards no certificate needs no certificate rules.
    const { rows: [plain] } = await db.query(`insert into public.courses (title,certificate_enabled,duration_minutes,language,weekly_effort_hours,
      lesson_order,lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,notify_lesson,notify_access,notify_results,notify_certificate)
      values ('No certificate',false,90,'English',2,'free','all',10,'access','days','results','open',365,false,false,false,true,true) returning id`)
    await db.query("update public.courses set status='published' where id=$1", [plain.id])
  })
  await as(learner, async () => assert.equal((await db.query('select public.course_setup_issues($1) as issues', [created.id])).rows[0].issues, null))
})

test('a course that awards no certificate never issues one', async () => {
  const { course, lesson } = await makeCourse('Workshop', { certificate_enabled: false })
  await as(learner, async () => {
    await complete(course, lesson)
    assert.equal((await status(course)).enabled, false)
    await assert.rejects(claim(course), { code: '22023', message: /does not award a certificate/ })
  })
})

test('automatic certificates issue when the last requirement is met and keep what was printed at the time', async () => {
  const { course, lesson } = await makeCourse('Automatic course', {
    certificate_issue: 'auto', certificate_valid_months: 12, certificate_show_hours: true, duration_minutes: 450,
    certificate_signatory_name: 'Priya Rao', certificate_signatory_title: 'Head of Training', certificate_note: 'Awarded with thanks',
  })
  await as(learner, async () => {
    assert.equal((await status(course)).eligible, false)
    assert.equal(await certificateOf(course), undefined)
    await complete(course, lesson)
    const certificate = await certificateOf(course)
    assert.ok(certificate, 'the certificate is issued as soon as the lesson is complete')
    assert.equal(Number(certificate.hours), 7.5)
    assert.equal(certificate.signatory_name, 'Priya Rao')
    assert.equal(certificate.signatory_title, 'Head of Training')
    assert.equal(certificate.note, 'Awarded with thanks')
    assert.equal(certificate.score, null)
    const months = (new Date(certificate.expires_at) - new Date(certificate.issued_at)) / (30.4 * 86400000)
    assert.ok(months > 11.5 && months < 12.5)
    const { rows: [notification] } = await db.query("select entity_id,message from public.learner_notifications where kind='certificate' and entity_id=$1", [certificate.id])
    assert.match(notification.message, /Automatic course/)
    assert.equal((await status(course)).certificate.id, certificate.id)
  })
  await db.query("update public.courses set certificate_signatory_name='Someone Else', certificate_note=null where id=$1", [course])
  const kept = await certificateOf(course)
  assert.equal(kept.signatory_name, 'Priya Rao')
  assert.equal(kept.note, 'Awarded with thanks')
})

test('every graded quiz must be passed at the minimum score, and held results do not count until released', async () => {
  const { course, lesson } = await makeCourse('Quiz course', {
    certificate_quiz: 'all', certificate_min_score: 70, certificate_result_display: 'both',
    certificate_grades: [{ label: 'Distinction', min: 90 }, { label: 'Merit', min: 70 }, { label: 'Pass', min: 0 }],
  })
  const first = await makeQuiz(course, 'Module 1')
  const held = await makeQuiz(course, 'Module 2', { result_timing: 'release' })
  await makeQuiz(course, 'Practice round', { kind: 'practice', pass_mode: null, pass_percent: null })
  await as(learner, async () => {
    await complete(course, lesson)
    await takeQuiz(first, 2)
    await takeQuiz(held, 1)
    let progress = await status(course)
    assert.deepEqual(progress.quizzes.map(quiz => [quiz.title, quiz.passed, quiz.percent]), [['Module 1', true, 100], ['Module 2', false, null]])
    assert.equal(progress.eligible, false)
    await assert.rejects(claim(course), { code: '22023' })
  })
  await as(admin, () => db.query('select public.release_quiz_results($1)', [held.quiz]))
  await as(learner, async () => {
    let progress = await status(course)
    assert.deepEqual(progress.quizzes.map(quiz => [quiz.passed, Number(quiz.percent)]), [[true, 100], [true, 50]])
    assert.equal(progress.quizzes_met, true)
    assert.equal(progress.score_met, false, '50% passes the quiz but is below the certificate minimum of 70%')
    await takeQuiz(held, 2)
    progress = await status(course)
    assert.equal(progress.eligible, true)
    assert.equal(Number(progress.score), 100)
    assert.equal(progress.grade, 'Distinction')
    const certificate = await claim(course)
    const issued = await certificateOf(course)
    assert.equal(issued.id, certificate)
    assert.equal(Number(issued.score), 100)
    assert.equal(issued.grade, 'Distinction')
    assert.equal(issued.expires_at, null)
  })
})

test('when staff approve certificates, learners request one and staff approve or decline it', async () => {
  const { course, lesson } = await makeCourse('Approved course', { certificate_issue: 'approve', certificate_lessons: 0 }, { enrol: [learner] })
  let first
  await as(learner, async () => {
    await assert.rejects(claim(course), { code: '22023', message: /Request it instead/ })
    first = (await db.query('select public.request_course_certificate($1) as id', [course])).rows[0].id
    assert.equal((await db.query('select public.request_course_certificate($1) as id', [course])).rows[0].id, first)
    await assert.rejects(db.query('select public.decide_certificate_request($1,true,null)', [first]), { code: '42501' })
    assert.equal((await status(course)).request.status, 'pending')
  })
  await as(other, async () => {
    await assert.rejects(db.query('select public.request_course_certificate($1)', [course]), { code: '22023' })
    assert.equal(await status(course), null)
    assert.deepEqual((await db.query('select id from public.certificate_requests')).rows, [])
  })
  await as(admin, async () => {
    assert.equal((await db.query('select public.decide_certificate_request($1,false,$2) as id', [first, 'Please finish the project first.'])).rows[0].id, null)
    await assert.rejects(db.query('select public.decide_certificate_request($1,true,null)', [first]), { code: '22023' })
  })
  let second
  await as(learner, async () => {
    const progress = await status(course)
    assert.deepEqual({ status: progress.request.status, note: progress.request.note }, { status: 'rejected', note: 'Please finish the project first.' })
    const { rows: [declined] } = await db.query("select message from public.learner_notifications where kind='certificate_request' and entity_id=$1", [course])
    assert.match(declined.message, /was not approved\. Please finish the project first\./)
    second = (await db.query('select public.request_course_certificate($1) as id', [course])).rows[0].id
    assert.notEqual(second, first)
  })
  let certificate
  await as(admin, async () => {
    const progress = (await db.query('select public.staff_certificate_progress($1,$2) as progress', [course, learner])).rows[0].progress
    assert.equal(progress.eligible, true)
    certificate = (await db.query('select public.decide_certificate_request($1,true,null) as id', [second])).rows[0].id
    assert.ok(certificate)
  })
  await as(owner, async () => {
    const { rows } = await db.query("select actor_id,changes from public.staff_audit_log where resource='certificate_request'")
    assert.deepEqual(rows.map(row => [row.actor_id, row.changes.decision]), [[admin, 'Rejected'], [admin, 'Approved']])
  })
  await as(learner, async () => {
    assert.equal((await certificateOf(course)).id, certificate)
    assert.equal((await status(course)).request.status, 'approved')
    assert.ok((await db.query("select 1 from public.learner_notifications where kind='certificate' and entity_id=$1", [certificate])).rows.length)
    assert.equal((await db.query('select public.staff_certificate_progress($1,$2) as progress', [course, learner])).rows[0].progress, null)
  })
  void lesson
})

test('verification shows the expiry date and signature images are private to staff and the holder', async () => {
  const signature = `${id(9)}/${id(10)}.png`
  const { course, lesson } = await makeCourse('Signed course', { certificate_issue: 'auto', certificate_valid_months: 6, certificate_signature_path: signature },
    { enrol: [learner, other] })
  await as(admin, () => db.query("insert into storage.objects (bucket_id,name) values ('certificate-media',$1)", [signature]))
  await as(learner, () => assert.rejects(db.query("insert into storage.objects (bucket_id,name) values ('certificate-media',$1)", [`${id(9)}/${id(11)}.png`])))
  await as(learner, () => complete(course, lesson))
  const certificate = await certificateOf(course)
  assert.equal(certificate.signature_path, signature)
  await as(learner, async () => assert.equal((await db.query("select name from storage.objects where bucket_id='certificate-media'")).rows.length, 1))
  await as(other, async () => assert.equal((await db.query("select name from storage.objects where bucket_id='certificate-media'")).rows.length, 0))
  await db.exec('set role anon')
  try {
    const { rows: [match] } = await db.query('select * from public.match_course_certificate($1,$2)', [certificate.id, 'asha learner'])
    assert.equal(new Date(match.expires_at).getTime(), new Date(certificate.expires_at).getTime())
  } finally {
    await db.exec('reset role')
  }
})
