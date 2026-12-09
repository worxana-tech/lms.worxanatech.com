import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trustedOrigin } from '../lib/transport.js'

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
