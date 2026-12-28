import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'

const url = process.env.SUPABASE_URL
if (url !== 'https://nmbrixsegncvnjnrqqik.supabase.co' || process.env.PGUSER !== 'postgres.nmbrixsegncvnjnrqqik') {
  throw new Error('This test is restricted to the isolated Worxana staging project.')
}
const admin = createClient(url, process.env.SUPABASE_RECOVERY_SECRET, { auth: { persistSession: false } })
const suffix = randomBytes(8).toString('hex')
const password = randomBytes(18).toString('base64url')
const accounts = []
let server
let browser
function sql(query) {
  return execFileSync('psql', ['-X', '-A', '-t', '--dbname=postgres', '--set=ON_ERROR_STOP=1', '--command', query], { encoding: 'utf8' }).trim()
}
async function cleanup(ids) {
  if (!ids.length) return
  for (const id of ids) assert.match(id, /^[0-9a-f-]{36}$/i)
  const list = ids.map(id => `'${id}'::uuid`).join(',')
  sql(`update public.profiles set role = 'learner' where id in (${list}) and role <> 'learner'`)
  sql(`delete from public.staff_audit_log where actor_id in (${list}) or subject_id in (${list})`)
  sql(`delete from public.learner_notifications where learner_id in (${list})`)
  sql(`delete from public.profiles where id in (${list})`)
  sql(`delete from public.staff_audit_log where subject_id in (${list})`)
  for (const id of ids) {
    const { error } = await admin.auth.admin.deleteUser(id)
    if (error) throw error
  }
}
try {
  const old = sql("select id from auth.users where email ~ '^manual-recovery-[0-9a-f]{16}-(owner|learner|staff)@example[.]test$'")
  await cleanup(old ? old.split('\n') : [])
  for (const name of ['owner', 'learner', 'staff']) {
    const email = `manual-recovery-${suffix}-${name}@example.test`
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: 'Recovery test' } })
    if (error) throw error
    accounts.push({ name, email, id: data.user.id })
  }
  const owner = accounts[0]
  const learner = accounts[1]
  const staff = accounts[2]
  sql(`update public.profiles set role = case id when '${owner.id}'::uuid then 'super_admin' when '${staff.id}'::uuid then 'admin' else role end where id in ('${owner.id}'::uuid, '${staff.id}'::uuid)`)
  server = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '3101'], {
    env: { ...process.env, APP_URL: 'http://127.0.0.1:3101', AUTH_CAPTCHA: 'off', VERCEL_ENV: '' }, stdio: 'ignore',
  })
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch('http://127.0.0.1:3101/account')).ok) break } catch {}
    await delay(1000)
    if (attempt === 29) throw new Error('Application failed to start')
  }
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('http://127.0.0.1:3101/account')
  await page.getByLabel('Email address').fill(owner.email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL('**/dashboard')
  await page.goto('http://127.0.0.1:3101/dashboard/access?account=' + learner.id)
  await page.locator('.account-open summary').filter({ hasText: 'Manual password recovery' }).click()
  const form = page.locator('.account-open form').filter({ has: page.getByRole('button', { name: 'Create reset link' }) })
  await form.getByLabel('Verification note').fill('Verified on a test phone call')
  await form.getByLabel('I verified the learner on a phone call.').check()
  await form.getByRole('button', { name: 'Create reset link' }).click()
  const linkField = form.getByLabel('Password reset link')
  await linkField.waitFor()
  const link = await linkField.inputValue()
  assert.ok(/^http:\/\/127\.0\.0\.1:3101\/account\/manual-recovery#(?:[0-9a-f]{56}|[0-9a-f]{64})$/.test(link), 'The recovery link has the expected origin and token format')
  const student = await browser.newContext()
  const studentPage = await student.newPage()
  await studentPage.goto(link)
  await studentPage.waitForURL('**/account?mode=reset')
  const newPassword = randomBytes(18).toString('base64url')
  await studentPage.getByLabel('New password', { exact: true }).fill(newPassword)
  await studentPage.getByRole('button', { name: 'Save password' }).click()
  await studentPage.waitForURL('**/dashboard')
  const login = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
  assert.equal((await login.auth.signInWithPassword({ email: learner.email, password: newPassword })).error, null)
  await studentPage.goto(link)
  await studentPage.waitForURL('**/account?mode=forgot&status=link-error')
  console.log('PASS: recovery link, password change, new login and single-use rejection on staging')
} catch (error) {
  console.error('Recovery verification failed:', error.message)
  process.exitCode = 1
} finally {
  await browser?.close()
  server?.kill()
  if (accounts.length) {
    try { await cleanup(accounts.map(account => account.id)) }
    catch (error) { console.error('Failed to remove disposable staging accounts:', error.message); process.exitCode = 1 }
  }
}
