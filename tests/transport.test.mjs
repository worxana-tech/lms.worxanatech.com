import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trustedOrigin } from '../lib/transport.js'
import { config } from '../netlify/edge-functions/account-rate-limit.ts'
import { ownerOnly, projectRef } from '../scripts/backup-archive.mjs'

test('hosted configurations require HTTPS and reject credentials and embedded paths', () => {
  for (const value of ['http://project.supabase.co', 'http://localhost:3000', 'https://user:pass@example.org',
    'https://example.org/path', 'https://example.org/?query', 'https://example.org/#fragment']) {
    assert.equal(trustedOrigin(value, 'production'), null)
  }
  assert.equal(trustedOrigin('https://project.supabase.co/', 'production'), 'https://project.supabase.co')
})

test('local HTTP is available on explicit loopback origins', () => {
  assert.equal(trustedOrigin('http://localhost:3000', ''), 'http://localhost:3000')
  assert.equal(trustedOrigin('http://127.0.0.1:54321', ''), 'http://127.0.0.1:54321')
  assert.equal(trustedOrigin('http://[::1]:54321', ''), 'http://[::1]:54321')
  assert.equal(trustedOrigin('http://example.org', ''), null)
})

test('Netlify limits account POSTs by network with room for 50 learners and retries', () => {
  assert.deepEqual(config.path, ['/account', '/account/'])
  assert.equal(config.method, 'POST')
  assert.deepEqual(config.rateLimit, { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] })
  assert.ok(50 * 2 < config.rateLimit.windowLimit)
})

test('backup validates the hosted project URL and requires one Drive owner permission', () => {
  const owner = 'info@worxanatech.com'
  const permission = { type: 'user', role: 'owner', emailAddress: owner }
  assert.equal(projectRef('https://abcdefghijklmnopqrst.supabase.co/'), 'abcdefghijklmnopqrst')
  assert.throws(() => projectRef('https://abcdefghijklmnopqrst.supabase.co@example.invalid'))
  assert.equal(ownerOnly([permission], owner), true)
  assert.equal(ownerOnly([permission, { type: 'anyone', role: 'reader' }], owner), false)
  assert.equal(ownerOnly([{ ...permission, emailAddress: 'another@example.invalid' }], owner), false)
})
