import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'

test('hosted Supabase registration trigger and public Data API', { timeout: 30000 }, async t => {
  const projectRef = process.env.SUPABASE_TEST_PROJECT_REF
  const publishableKey = process.env.SUPABASE_TEST_PUBLISHABLE_KEY
  const adminKey = process.env.SUPABASE_TEST_ADMIN_KEY
  assert.match(projectRef || '', /^[a-z0-9]{20}$/, 'Set SUPABASE_TEST_PROJECT_REF to the hosted development project reference')
  assert.ok(publishableKey && adminKey, 'Set the hosted development keys in .env.test.local')
  const url = `https://${projectRef}.supabase.co`

  const options = { auth: { autoRefreshToken: false, persistSession: false } }
  const admin = createClient(url, adminKey, options)
  const learner = createClient(url, publishableKey, options)
  const guest = createClient(url, publishableKey, options)
  const password = randomUUID()
  const email = `phase1-${randomUUID()}@example.com`
  const courses = [
    { id: randomUUID(), title: 'Smoke test published course', status: 'published' },
    { id: randomUUID(), title: 'Smoke test private course', status: 'draft' },
  ]
  const courseIds = courses.map(course => course.id)
  const created = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { role: 'super_admin' },
  })
  requireSuccess(created.error)
  const userId = created.data.user.id
  t.after(async () => {
    requireSuccess((await admin.from('profiles').delete().eq('id', userId)).error)
    requireSuccess((await admin.auth.admin.deleteUser(userId)).error)
  })

  const signedIn = await learner.auth.signInWithPassword({ email, password })
  requireSuccess(signedIn.error)
  const profile = await learner.from('profiles').select('id,role').eq('id', userId).single()
  requireSuccess(profile.error)
  assert.deepEqual(profile.data, { id: userId, role: 'learner' })
  const anonymousProfile = await guest.from('profiles').select('id').eq('id', userId)
  assert.equal(anonymousProfile.error?.code, '42501', 'Guests should be denied profile reads')
  const roleWrite = await learner.from('profiles').update({ role: 'super_admin' }).eq('id', userId)
  assert.equal(roleWrite.error?.code, '42501', 'Learners should be denied role changes')

  requireSuccess((await admin.from('courses').insert(courses)).error)
  t.after(async () => requireSuccess((await admin.from('courses').delete().in('id', courseIds)).error))
  const catalogue = await guest.from('courses').select('id').in('id', courseIds)
  requireSuccess(catalogue.error)
  assert.deepEqual(catalogue.data, [{ id: courses[0].id }])
})

function requireSuccess(error) {
  assert.ok(!error, error?.message)
}
