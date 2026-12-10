import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'

const project = 'https://kfrkmucazlgpdzsssjqf.supabase.co'
const website = 'https://lms-worxanatech-com.vercel.app'
if (process.env.SUPABASE_URL !== project || process.env.PGUSER !== 'postgres.kfrkmucazlgpdzsssjqf' || process.env.RUN_LIVE_SYNTHETIC_TESTS !== 'yes') {
  throw new Error('Live test target or explicit test flag is missing.')
}
const admin = createClient(project, process.env.SUPABASE_RECOVERY_SECRET, { auth: { persistSession: false } })
const suffix = randomBytes(8).toString('hex')
console.log(`Disposable authentication test batch: ${suffix}`)
const accounts = []
let browser
const sql = query => execFileSync('psql', ['-X', '-A', '-t', '--dbname=postgres', '--set=ON_ERROR_STOP=1', '--command', query], { encoding: 'utf8' }).trim()
try {
  for (let index = 0; index < 50; index++) {
    const email = `lms-load-${suffix}-${index}@example.test`
    const password = randomBytes(18).toString('base64url')
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: 'Temporary load test' } })
    if (error) throw error
    accounts.push({ email, password, id: data.user.id })
  }
  browser = await chromium.launch({ headless: true })
  const contexts = await Promise.all(accounts.map(() => browser.newContext()))
  const pages = await Promise.all(contexts.map(context => context.newPage()))
  await Promise.all(pages.map(page => page.goto(`${website}/account`)))
  await Promise.all(pages.map(async (page, index) => {
    await page.getByLabel('Email address').fill(accounts[index].email)
    await page.getByLabel('Password', { exact: true }).fill(accounts[index].password)
  }))
  const start = Date.now()
  const results = await Promise.allSettled(pages.map(async page => {
    await page.getByRole('button', { name: 'Sign in', exact: true }).click({ timeout: 60000 })
    await page.waitForURL('**/dashboard', { timeout: 60000 })
  }))
  const success = results.filter(result => result.status === 'fulfilled').length
  console.log(`Live simultaneous logins: ${success}/50 in ${Date.now() - start} ms`)
  assert.equal(success, 50, 'Some synthetic learners could not sign in')
  const page = await (await browser.newContext()).newPage()
  const email = `lms-load-${suffix}-signup@example.test`
  await page.goto(`${website}/account?mode=signup`)
  await page.getByLabel('Full name').fill('Temporary signup test')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(randomBytes(18).toString('base64url'))
  await page.getByRole('checkbox').check()
  try {
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await page.waitForURL('**/dashboard', { timeout: 30000 })
    console.log('PASS: live email signup reached the dashboard without confirmation')
  } finally {
    const id = sql(`select id from auth.users where email = '${email}'`)
    if (id) accounts.push({ id })
  }
} catch (error) {
  console.error('Live authentication verification failed:', error.message)
  process.exitCode = 1
} finally {
  await browser?.close()
  if (accounts.length) {
    try {
      const ids = accounts.map(account => {
        assert.match(account.id, /^[0-9a-f-]{36}$/i)
        return `'${account.id}'::uuid`
      }).join(',')
      sql(`delete from public.staff_audit_log where actor_id in (${ids}) or subject_id in (${ids})`)
      sql(`delete from public.learner_notifications where learner_id in (${ids})`)
      sql(`delete from public.profiles where id in (${ids})`)
      sql(`delete from public.staff_audit_log where subject_id in (${ids})`)
      for (const account of accounts) {
        const { error } = await admin.auth.admin.deleteUser(account.id)
        if (error) throw error
      }
      console.log('Removed all disposable live test accounts')
    } catch (error) {
      console.error('Could not remove every disposable live account:', error.message)
      process.exitCode = 1
    }
  }
}
