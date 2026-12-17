import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'

// Analytics: numbers are counted in Postgres, staff see course data, only the Super Admin sees money,
// and a learner sees only their own progress.
const db = new PGlite()
const id = number => `00000000-0000-4000-9200-${String(number).padStart(12, '0')}`
const [active, idle, admin, owner, course, shop, firstLesson, secondLesson, liveLesson, other] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id)
let sequence = 100
const nextId = () => id(sequence++)

const today = () => db.query("select (now() at time zone 'Asia/Kolkata')::date as day").then(result => result.rows[0].day)
let from, to

async function as(user, check) {
  await db.exec(user ? 'set role authenticated' : 'set role anon')
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ''])
    return await check()
  } finally {
    await db.exec('reset role')
  }
}

const value = (sql, params = []) => db.query(sql, params).then(result => Object.values(result.rows[0] ?? {})[0])
const courseColumns = 'title,status,certificate_lessons,certificate_quiz,certificate_attendance,certificate_enabled,certificate_min_score,' +
  'certificate_issue,certificate_valid_months,certificate_result_display,certificate_show_hours,language,weekly_effort_hours,lesson_order,' +
  'lesson_release,join_window_minutes,recording_access,access_mode,after_expiry,enrolment_kind,default_access_days,notify_class,' +
  'notify_lesson,notify_access,notify_results,notify_certificate'
const courseValues = "'published',100,'if_configured',0,true,0,'claim',0,'none',false,'English',4,'free','all',15,'access','days'," +
  "'results','open',365,false,false,false,true,true"

before(async () => {
  await applyLearningMigrations(db)
  for (const [user, name] of [[active, 'Asha'], [idle, 'Ivan'], [admin, 'Admin'], [owner, 'Owner'], [other, 'Olga']]) {
    await db.query('insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)',
      [user, `${name.toLowerCase()}@example.com`, JSON.stringify({ full_name: name })])
  }
  await db.query("update public.profiles set role='admin' where id=$1", [admin])
  await db.query("update public.profiles set role='super_admin' where id=$1", [owner])
  for (const [courseId, title] of [[course, 'Analytics course'], [shop, 'Paid course']]) {
    await db.query(`insert into public.courses (id,${courseColumns}) values ($1,$2,${courseValues})`, [courseId, title])
  }
  await db.query(`insert into public.lessons (id,course_id,title,published,position) values
    ($1,$3,'First lesson',true,1),($2,$3,'Second lesson',true,2)`, [firstLesson, secondLesson, course])
  await db.query(`insert into public.lessons (id,course_id,title,published,position,meet_url,session_starts_at,session_ends_at)
    values ($1,$2,'Live class',true,3,'https://meet.google.com/abc-defg-hij',now()-interval '2 hours',now()-interval '1 hour')`, [liveLesson, course])
  await as(owner, async () => {
    for (const email of ['asha@example.com', 'ivan@example.com']) {
      await db.query("select public.grant_course_access($1,$2,'Analytics tests')", [course, email])
    }
    await db.query("select public.set_course_commerce($1,50000,false,365,null,null,'Test terms')", [shop])
  })
  from = await today()
  to = from
})

after(() => db.close())

test('staff numbers are counted in the database for the chosen period and course', async () => {
  await as(active, async () => {
    for (const lesson of [firstLesson, secondLesson, liveLesson]) await db.query('select public.record_lesson_progress($1,$2,true)', [course, lesson])
  })
  await db.query(`insert into public.course_attendance (learner_id,course_id,lesson_id,marked_by,marked_at,present)
    values ($1,$3,$4,$5,now(),true),($2,$3,$4,$5,now(),false)`, [active, idle, course, liveLesson, admin])

  const summary = await as(admin, () => value('select public.analytics_summary($1,$2,$3,null)', [from, to, course]))
  assert.equal(summary.current.active_learners, 1)
  assert.equal(summary.current.new_enrolments, 2)
  assert.equal(summary.current.lessons_completed, 3)
  assert.equal(summary.current.course_completions, 1)
  assert.equal(Number(summary.current.attendance_rate), 50)
  assert.equal(summary.previous.new_enrolments, 0)

  const trends = await as(admin, () => value('select public.analytics_trends($1,$2,$3,null)', [from, to, course]))
  assert.deepEqual(trends.funnel, { enrolled: 2, started: 1, halfway: 1, completed: 1 })
  assert.equal(trends.enrolments.length, 1)
  assert.equal(trends.enrolments[0].value, 2)
  assert.deepEqual(trends.dropoff.map(lesson => [lesson.title, lesson.reached]), [['First lesson', 1], ['Second lesson', 1], ['Live class', 1]])

  const attendance = await as(admin, () => value('select public.analytics_attendance($1,$2,$3,null)', [from, to, course]))
  assert.deepEqual(attendance.map(row => [row.title, row.marked, row.present]), [['Live class', 2, 1]])

  const learners = await as(admin, () => value('select public.analytics_learners($1,$2,$3,null,50,0)', [from, to, course]))
  assert.equal(learners.total, 2)
  const byName = Object.fromEntries(learners.rows.map(row => [row.learner_name, row]))
  assert.equal(Number(byName.Asha.progress), 100)
  assert.equal(byName.Asha.needs_attention, false)
  assert.equal(byName.Ivan.needs_attention, true, 'no activity at all needs attention')
  assert.equal(learners.rows[0].learner_name, 'Ivan', 'learners who need attention come first')
})

test('a failed graded quiz with no attempts left needs attention, and hard questions need ten answers', async () => {
  const quiz = nextId()
  await db.query(`insert into public.course_quizzes (id,course_id,title,is_final,kind,pass_mode,pass_percent,attempt_limit,cooldown_minutes,
    retake_after_pass,score_policy,result_timing,show_score,show_pass_fail,show_question_results,show_correct_answers,show_explanations,
    answer_reveal,navigation,shuffle_questions,shuffle_choices,question_selection,tab_warning,timed,negative_marking,partial_marks,availability,
    prerequisite,show_rules) values ($1,$2,'Checkpoint',false,'graded','percent',50,1,0,true,'highest','submit',true,true,true,true,true,
    'immediately','free',false,false,'all',false,false,false,false,'always','none',true)`, [quiz, course])
  const question = nextId()
  await db.query(`insert into public.quiz_questions (id,quiz_id,prompt,kind,choices,correct_choices,marks,position)
    values ($1,$2,'Which join keeps every left row?','single',array['LEFT JOIN','INNER JOIN'],array[1],1,1)`, [question, quiz])
  await db.query('update public.course_quizzes set published=true where id=$1', [quiz])
  await as(idle, async () => {
    const sitting = await value('select public.start_quiz_attempt($1)', [quiz])
    await db.query('select public.save_quiz_answer($1,$2,$3,false)', [sitting, question, JSON.stringify([2])])
    await db.query('select public.submit_quiz_attempt($1)', [sitting])
  })
  const learners = await as(admin, () => value('select public.analytics_learners($1,$2,$3,null,50,0)', [from, to, course]))
  const ivan = learners.rows.find(row => row.learner_name === 'Ivan')
  assert.equal(ivan.failed_quiz, true)
  assert.equal(ivan.needs_attention, true)
  assert.equal(Number(ivan.quiz_average), 0)

  const assessments = await as(admin, () => value('select public.analytics_assessments($1,$2,$3,null)', [from, to, course]))
  const row = assessments.quizzes.find(item => item.quiz_id === quiz)
  assert.equal(row.attempts, 1)
  assert.equal(Number(row.pass_rate), 0)
  assert.deepEqual(assessments.hardest, [], 'one answer is not enough to call a question hard')
})

test('revenue is Super Admin only and its totals equal the Payments page', async () => {
  let order
  await as(other, async () => { order = await value('select public.start_course_order($1)', [shop]) })
  await as(owner, async () => {
    await db.query("select public.record_bank_event($1,'payment',50000,'ANALYTICS1','Bank statement checked')", [order])
    await db.query("select public.record_bank_event($1,'refund',5000,'ANALYTICS2','Bank statement checked')", [order])
    const revenue = await value('select public.analytics_revenue($1,$2,null,null,$3)', [from, to, 'day'])
    const payments = await value('select public.finance_checkout_summary(null,null,$1,$2,null,null,null)', [from, to])
    for (const key of ['gross', 'refunds', 'successful', 'pending', 'failed', 'cancelled']) {
      assert.equal(Number(revenue[key]), Number(payments[key]), `${key} matches the Payments page`)
    }
    assert.equal(Number(revenue.gross), 50000)
    assert.equal(Number(revenue.average_order), 50000)
    assert.deepEqual(revenue.courses.map(row => [row.title, Number(row.gross), Number(row.refunds)]), [['Paid course', 50000, 5000]])
    const byCourse = await value('select public.analytics_revenue($1,$2,$3,null,$4)', [from, to, shop, 'month'])
    const paymentsByCourse = await value('select public.finance_checkout_summary(null,$3,$1,$2,null,null,null)', [from, to, shop])
    assert.equal(Number(byCourse.gross), Number(paymentsByCourse.gross))
    assert.equal(byCourse.series.length, 1)
  })
  await as(admin, () => assert.rejects(db.query('select public.analytics_revenue($1,$2,null,null,$3)', [from, to, 'day']), { code: '42501' }))
})

test('learners cannot read staff analytics, and each learner sees only their own progress', async () => {
  for (const learner of [active, idle]) {
    await as(learner, async () => {
      for (const sql of ['select public.analytics_summary($1,$2,null,null)', 'select public.analytics_trends($1,$2,null,null)',
        'select public.analytics_assessments($1,$2,null,null)', 'select public.analytics_attendance($1,$2,null,null)',
        'select public.analytics_learners($1,$2,null,null,50,0)']) {
        await assert.rejects(db.query(sql, [from, to]), { code: '42501' })
      }
      await assert.rejects(db.query("select public.analytics_revenue($1,$2,null,null,'day')", [from, to]), { code: '42501' })
    })
  }
  const asha = await as(active, () => value('select public.learner_progress_report()'))
  const ivan = await as(idle, () => value('select public.learner_progress_report()'))
  assert.equal(asha.weeks.length, 12)
  assert.equal(asha.weeks.at(-1).value, 3)
  assert.equal(Number(asha.attendance), 100)
  assert.equal(ivan.weeks.at(-1).value, 0)
  assert.equal(Number(ivan.attendance), 0)
  assert.equal(asha.quizzes.length, 0, 'another learner’s quiz never appears')
  assert.equal(ivan.quizzes.length, 1)
  assert.equal(Number(ivan.quizzes[0].pass_mark), 50)
  await as(null, async () => {
    await assert.rejects(db.query('select public.learner_progress_report()'), { code: '42501' })
    await assert.rejects(db.query('select public.analytics_summary($1,$2,null,null)', [from, to]), { code: '42501' })
  })
})

test('filters are checked: a batch must belong to the course and ranges are limited', async () => {
  const batch = nextId()
  await db.query(`insert into public.course_batches (id,course_id,name,starts_on,ends_on,enrol_opens_at,enrol_closes_at,class_days,class_starts,class_ends)
    values ($1,$2,'Evening',current_date,current_date+30,now()-interval '1 day',now()+interval '10 days',array[1,3],'18:00','19:00')`, [batch, course])
  await as(admin, async () => {
    await assert.rejects(db.query('select public.analytics_summary($1,$2,$3,$4)', [from, to, shop, batch]), { code: '22023' })
    await assert.rejects(db.query("select public.analytics_summary($1::date,$1::date - 1,null,null)", [from]), { code: '22023' })
    await assert.rejects(db.query("select public.analytics_summary($1::date - 500,$1::date,null,null)", [from]), { code: '22023' })
    const scoped = await value('select public.analytics_summary($1,$2,null,$3)', [from, to, batch])
    assert.equal(scoped.current.new_enrolments, 0, 'nobody is in the new batch yet')
  })
})
