import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'

// Load only a local, ignored file. Never log Cookie, response bodies or Set-Cookie.
try { process.loadEnvFile('.env.local') } catch (error) { if (error.code !== 'ENOENT') throw error }
const target = process.argv[2]
assert.ok(target, 'Usage: npm run smoke:deployment -- https://lms.worxanatech.com')
const origin = new URL(target)
assert.ok(origin.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(origin.hostname),
  'Use HTTPS or a loopback development URL')

async function request(path) {
  return fetch(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(15000) })
}

async function catalogue() {
  const start = performance.now()
  const response = await request('/catalogue')
  assert.equal(response.status, 200, 'Catalogue should be public')
  const html = await response.text()
  assert.ok(html.includes('Course catalogue'), 'Missing catalogue heading')
  assert.ok(!/course catalogue is awaiting setup|catalogue is temporarily unavailable/i.test(html), 'Catalogue unavailable')
  return Math.round(performance.now() - start)
}

const times = await Promise.all(Array.from({ length: 20 }, catalogue))
times.sort((a, b) => a - b)
console.log(`Catalogue responded to 20 simultaneous requests. p95 ${times[18]} ms, max ${times[19]} ms.`)

for (const path of ['/dashboard', '/dashboard/orders/export', '/dashboard/courses']) {
  const response = await request(path)
  assert.ok([302, 303, 307, 308].includes(response.status), `${path} must require sign-in`)
  assert.equal(new URL(response.headers.get('location'), origin).pathname, '/account')
}
console.log('Guest access to account, finance export and course editing was denied.')

const cookie = process.env.SMOKE_COOKIE?.trim()
if (cookie) {
  const production = 'https://lms-worxanatech-com.vercel.app'
  assert.ok(origin.origin === production || (origin.origin === process.env.SMOKE_LOCAL_ORIGIN &&
    ['localhost','127.0.0.1'].includes(origin.hostname)), 'Refusing to send the cookie to another host')
  const routes = process.env.SMOKE_DETAILS_ONLY === '1' ? [] : ['', '/courses', '/learners', '/marking', '/certificate-requests', '/paths', '/orders',
    '/commerce', '/settings', '/access', '/access?view=log', '/search?search=worxana', '/drive-sharing', '/profile']
  const extra = (process.env.SMOKE_DASHBOARD_PATHS || '').split(',').filter(Boolean)
  for (const path of extra) {
    assert.ok(/^\/dashboard\/[a-z0-9/?=&_-]+$/i.test(path), 'Expected a dashboard path')
    routes.push(path.slice('/dashboard'.length))
  }
  assert.ok(routes.length, 'Specify at least one dashboard path')
  async function signed(path) {
    const start = performance.now()
    const response = await fetch(new URL('/dashboard' + path, origin), {
      headers: { Cookie: cookie }, redirect: 'manual', signal: AbortSignal.timeout(15000),
    })
    const headers = performance.now()
    const html = await response.text()
    const end = performance.now()
    assert.ok(response.ok && html.includes('/dashboard/settings') && html.includes('<h1') &&
      !/NEXT_REDIRECT|NEXT_HTTP_ERROR_FALLBACK|Application error|could not be loaded/i.test(html),
    'Expected signed-in Super Admin content for ' + label(path) + ' (check session and permissions)')
    return { ttfb: headers - start, complete: end - start }
  }
  async function measure(route) {
    try { return await signed(route) } catch (error) {
      if (error.name !== 'TimeoutError') throw error
      console.log(label(route), 'request timed out at 15000 ms')
      process.exitCode = 1
      return { ttfb: Infinity, complete: Infinity }
    }
  }
  const p95 = values => Math.round(values.sort((a,b) => a-b)[Math.ceil(values.length * .95) - 1])
  const over = []
  console.log('Signed-in p95 in ms, 20 warm requests per route, including network time.')
  const label = route => '/dashboard' + route.replace(/[0-9a-f-]{36}/gi, '[id]')
  for (const route of routes) {
    await measure(route)
    const samples = []
    for (let index = 0; index < 20; index++) samples.push(await measure(route))
    const ttfb = p95(samples.map(item => item.ttfb))
    const complete = p95(samples.map(item => item.complete))
    const budget = route === '/access' ? 600 : 400
    if (complete > budget) over.push(label(route))
    console.log(label(route), 'TTFB', ttfb, 'complete', complete, 'budget', budget)
  }
  if (over.length) console.warn('Full responses above target', over.join(', '))
} else console.log('Signed-in timings skipped. SMOKE_COOKIE is unset.')
