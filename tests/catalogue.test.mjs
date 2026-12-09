import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'

const publishableKey = 'sb_publishable_local_fixture'
let response
let request
const api = createServer((incoming, outgoing) => {
  request = { url: incoming.url, key: incoming.headers.apikey }
  if (response.hang) return
  outgoing.writeHead(response.status, { 'Content-Type': 'application/json' })
  outgoing.end(JSON.stringify(response.body))
})
const apps = []
let configured
let setup
let demo
let production

async function startApp(env) {
  const child = spawn(process.execPath, [
    'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '0',
  ], { env: { ...process.env, ...env, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  apps.push(child)
  return new Promise((resolve, reject) => {
    let output = ''
    const timeout = setTimeout(() => reject(new Error('Next.js did not start. Run npm run build first.\n' + output)), 15000)
    child.once('error', error => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Next.js stopped (${code}).\n${output}`))
    })
    child.stderr.on('data', chunk => { output += chunk })
    child.stdout.on('data', chunk => {
      output += chunk
      const url = output.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1]
      if (url && output.includes('Ready')) {
        clearTimeout(timeout)
        resolve(url)
      }
    })
  })
}

before(async () => {
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const apiUrl = `http://127.0.0.1:${api.address().port}`
  configured = await startApp({ SUPABASE_URL: apiUrl, SUPABASE_PUBLISHABLE_KEY: publishableKey, WORXANA_DEMO_MODE: '0' })
  setup = await startApp({ SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: publishableKey, WORXANA_DEMO_MODE: '0' })
})

after(async () => {
  await Promise.all(apps.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
    const ended = once(child, 'exit')
    child.kill()
    await ended
  }))
  api.closeAllConnections()
  await new Promise(resolve => api.close(resolve))
})

async function html(url = configured) {
  const page = await fetch(url, { signal: AbortSignal.timeout(10000) })
  assert.equal(page.status, 200)
  return page.text()
}

test('missing connection settings display a setup notice', async () => {
  assert.match(await html(setup), /course catalogue is awaiting setup/)
})

test('responses include frame, MIME type and referrer protections', async () => {
  const response = await fetch(setup)
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
})

test('catalogue requests only public fields and published status, and renders text safely', async () => {
  response = { status: 200, body: [
    { id: 'a', title: 'ServiceNow ⚙', summary: '<script>fixture()</script>' },
    { id: 'b', title: 'Workflow Basics', summary: '' },
  ] }
  const page = await html()
  assert.match(page, /ServiceNow ⚙/)
  assert.match(page, /Workflow Basics/)
  assert.match(page, /&lt;script&gt;fixture\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(page, /<script>fixture\(\)<\/script>/)
  const url = new URL(request.url, 'http://127.0.0.1')
  assert.equal(url.pathname, '/rest/v1/courses')
  assert.equal(url.searchParams.get('select'), 'id,title,summary')
  assert.equal(url.searchParams.get('status'), 'eq.published')
  assert.equal(url.searchParams.get('order'), 'title.asc,id.asc')
  assert.equal(request.key, publishableKey)
})

test('an empty successful response displays the empty catalogue', async () => {
  response = { status: 200, body: [] }
  assert.match(await html(), /Courses will appear here as they are published/)
})

test('API errors and unexpected successful payloads display the error message', async () => {
  for (const fixture of [
    { status: 503, body: { message: 'private fixture database error' } },
    { status: 200, body: { message: 'private fixture database error' } },
  ]) {
    response = fixture
    const page = await html()
    assert.match(page, /catalogue is temporarily unavailable/)
    assert.doesNotMatch(page, /private fixture database error/)
  }
})

test('a stalled API request times out and displays the error message', async () => {
  response = { hang: true }
  assert.match(await html(), /catalogue is temporarily unavailable/)
})

test('account forms distinguish sign-in, registration, and recovery', async () => {
  const login = await html(`${configured}/account?mode=constructor`)
  assert.match(login, /<h1[^>]*>Sign in<\/h1>/)
  assert.match(login, /autoComplete="current-password"/i)
  const signup = await html(`${configured}/account?mode=signup`)
  assert.match(signup, /Create your account/)
  assert.match(signup, /autoComplete="new-password"/i)
  const forgot = await html(`${configured}/account?mode=forgot`)
  assert.match(forgot, /Send a reset link/)
  assert.doesNotMatch(forgot, /name="password"/)
})

test('a visitor without a session is redirected away from the dashboard', async () => {
  const page = await fetch(`${configured}/dashboard`, { redirect: 'manual' })
  assert.equal(page.status, 307)
  assert.equal(new URL(page.headers.get('location'), configured).pathname, '/account')
})

test('an incomplete recovery callback returns to the local recovery page', async () => {
  const target = new URL('/auth/callback?flow=recovery&next=https://example.com', configured)
  const page = await fetch(target, { redirect: 'manual' })
  assert.equal(page.status, 307)
  const location = new URL(page.headers.get('location'), configured)
  assert.equal(location.pathname, '/account')
  assert.equal(location.searchParams.get('mode'), 'forgot')
  assert.equal(location.searchParams.get('status'), 'link-error')
  assert.notEqual(location.hostname, 'example.com')
})

test('a public course page shows its summary and asks the visitor to sign in', async () => {
  const id = '00000000-0000-4000-8000-000000000006'
  response = { status: 200, body: [{ id, title: 'Pilot course', summary: 'Course introduction' }] }
  const page = await html(`${configured}/courses/${id}`)
  assert.match(page, /Pilot course/)
  assert.match(page, /Course introduction/)
  assert.match(page, /to open your lessons/)
  const query = new URL(request.url, 'http://127.0.0.1')
  assert.equal(query.searchParams.get('status'), 'eq.published')
})

test('a guest cannot open a lesson or request a PDF download', async () => {
  const path = '/courses/00000000-0000-4000-8000-000000000006/lessons/00000000-0000-4000-8000-000000000008'
  for (const location of [path, `${path}/handout`, '/dashboard/courses', '/dashboard/profile']) {
    const page = await fetch(`${configured}${location}`, { redirect: 'manual' })
    assert.equal(page.status, 307)
    assert.equal(new URL(page.headers.get('location'), configured).pathname, '/account')
  }
})

test('demo routes and sample courses are available only in a demo environment', async () => {
  const settings = { WORXANA_DEMO_MODE: '1', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' }
  demo = await startApp({ ...settings, VERCEL_ENV: '' })
  production = await startApp({ ...settings, VERCEL_ENV: 'production' })
  const landing = await html(demo)
  assert.match(landing, /Explore learning paths/)
  assert.match(landing, /6<!-- --> <!-- -->courses/)
  const course = await html(`${demo}/demo/platform-essentials`)
  assert.match(course, /Course outline/)
  assert.match(course, /Try a knowledge check/)
  const learner = await html(`${demo}/demo/roles/learner`)
  assert.match(learner, /My learning/)
  assert.doesNotMatch(learner, /Bank ledger/)
  const admin = await html(`${demo}/demo/roles/admin`)
  assert.match(admin, /Course administration/)
  assert.match(admin, /Publish demo course/)
  assert.doesNotMatch(admin, /Bank ledger/)
  const controller = await html(`${demo}/demo/roles/super-admin`)
  assert.match(controller, /Payments and approvals/)
  assert.match(controller, /Bank ledger/)
  assert.match(controller, /Approve demo access/)
  const publicLanding = await html(production)
  assert.doesNotMatch(publicLanding, /ServiceNow Platform Essentials/)
  for (const path of ['/demo/platform-essentials', '/demo/roles', '/demo/roles/super-admin']) {
    const response = await fetch(new URL(path, production), { redirect: 'manual' })
    assert.equal(response.status, 404)
  }
})
