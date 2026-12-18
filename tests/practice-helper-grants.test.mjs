import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'

// Supabase's default privileges let every signed-in user execute new public functions. The two practice
// helpers are internal, so 202612180001 takes that right away again. Copy the Supabase default first,
// then check the migration removes it while learners still reach practice through the public functions.
const db = new PGlite()
const learner = '00000000-0000-4000-9300-000000000001'
const helpers = ['public.can_use_quiz(uuid)', 'public.practice_question_count(public.course_quizzes)']

before(async () => {
  await applyLearningMigrations(db, async file => {
    if (file.startsWith('202612180001_')) await db.exec(`grant execute on function ${helpers.join(', ')} to authenticated`)
  })
  await db.query('insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values ($1,$2,now(),$3)',
    [learner, 'learner@example.com', JSON.stringify({ full_name: 'Learner' })])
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

const can = async (role, fn) => (await db.query('select has_function_privilege($1,$2,$3) as ok', [role, fn, 'execute'])).rows[0].ok

test('practice helpers: neither signed-in users nor visitors can call them directly', async () => {
  for (const fn of helpers) {
    assert.equal(await can('authenticated', fn), false, fn + ' must not be callable by signed-in users')
    assert.equal(await can('anon', fn), false, fn + ' must not be callable by visitors')
  }
  await assert.rejects(as(learner, () => db.query("select public.can_use_quiz('00000000-0000-4000-9300-000000000099')")),
    /permission denied/, 'a learner calling the helper directly is refused')
})

test('practice helpers: the public practice functions still work for the people they are meant for', async () => {
  assert.equal(await can('anon', 'public.public_practice_sets()'), true)
  assert.equal(await can('authenticated', 'public.learner_practice_sets()'), true)
  assert.equal(await can('authenticated', 'public.start_practice_round(uuid,uuid)'), true)
  // learner_practice_sets calls can_use_quiz and practice_question_count inside; it runs as the owner.
  const sets = await as(learner, () => db.query('select public.learner_practice_sets() as sets'))
  assert.ok(Array.isArray(sets.rows[0].sets), 'a signed-in learner still gets the practice list')
  const open = await as(null, () => db.query('select * from public.public_practice_sets()'))
  assert.ok(Array.isArray(open.rows), 'a visitor still gets the free practice list')
})
