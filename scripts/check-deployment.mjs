import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'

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
  assert.match(html, /Course catalogue/)
  assert.doesNotMatch(html, /course catalogue is awaiting setup|catalogue is temporarily unavailable/i)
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
