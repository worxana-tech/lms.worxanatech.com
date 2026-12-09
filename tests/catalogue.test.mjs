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
  configured = await startApp({ SUPABASE_URL: apiUrl, SUPABASE_PUBLISHABLE_KEY: publishableKey })
  setup = await startApp({ SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: publishableKey })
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
