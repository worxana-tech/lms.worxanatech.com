import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { trustedOrigin } from '../lib/transport.js'
import { config } from '../netlify/edge-functions/account-rate-limit.ts'
import { ownerOnly, projectRef, referencedHandouts, validateArchiveFiles } from '../scripts/backup-archive.mjs'
import { quizDeadline, quizSecondsLeft, submitExpiredQuiz } from '../lib/quiz-clock.js'
import { dateInIndia, shortDate } from '../lib/dates.js'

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

test('backup requires the handout versions in the captured dump and verifies the archived bytes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'worxana-handouts-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'objects'))
  const course = '00000000-0000-4000-8000-000000000101'
  const legacy = '00000000-0000-4000-8000-000000000102'
  const lesson = '00000000-0000-4000-8000-000000000103'
  const earlier = '00000000-0000-4000-8000-000000000104'
  const replacement = '00000000-0000-4000-8000-000000000105'
  const dump = version => [
    'SET search_path = public;',
    'COPY public.lessons (id, body, course_id, has_handout, handout_version) FROM stdin;',
    [legacy, 'Lesson\\twith\\nformatting', course, 't', '\\N'].join('\t'),
    [lesson, 'Versioned lesson', course, 't', version].join('\t'),
    '\\.',
  ]
  const required = await referencedHandouts(dump(replacement))
  const legacyKey = course + '/' + legacy + '/handout.pdf'
  const replacementKey = course + '/' + lesson + '/' + replacement + '.pdf'
  assert.deepEqual([...required], [legacyKey, replacementKey])
  const fixture = Buffer.from('%PDF-1.7 fixture')
  const sha256 = createHash('sha256').update(fixture).digest('hex')
  const manifest = { format: 1, buckets: [{ id: 'course-handouts' }], objects:
    [legacyKey, course + '/' + lesson + '/' + earlier + '.pdf'].map((key, index) => ({ key, bucket: 'course-handouts', file: String(index), sha256 })) }
  await writeFile(join(directory, 'objects', '0'), fixture)
  await writeFile(join(directory, 'objects', '1'), fixture)
  // The Storage scan captured the old version before the database snapshot saw the replacement.
  await assert.rejects(validateArchiveFiles(directory, manifest, required), /references a handout missing/)
  await assert.rejects(validateArchiveFiles(directory, { ...manifest, objects: [] }, required), /references a handout missing/)
  await validateArchiveFiles(directory, manifest, await referencedHandouts(dump(earlier)))
  manifest.objects[1].key = replacementKey
  await validateArchiveFiles(directory, manifest, required)
  await writeFile(join(directory, 'objects', '1'), '%PDF-1.7 damaged')
  await assert.rejects(validateArchiveFiles(directory, manifest, required), /failed checksum validation/)
  await assert.rejects(referencedHandouts(dump(replacement).slice(0, -1)), /complete public\.lessons data/)
  const oldDump = ['COPY public.lessons (id, course_id, has_handout) FROM stdin;', [legacy, course, 't'].join('\t'), '\\.']
  assert.deepEqual([...await referencedHandouts(oldDump)], [legacyKey])
})

test('quiz timing uses a fresh server sample after delayed hydration and reopening', () => {
  const expires = new Date('2026-12-10T10:01:00Z')
  const started = expires.getTime() - 60000
  const hydrated = quizDeadline(expires.toISOString(), started + 20000, 20000, 20200)
  assert.equal(quizSecondsLeft(hydrated, 20200), 40)
  // Navigation gives the browser a new monotonic origin. The original expiry still applies.
  const reopened = quizDeadline(expires.toISOString(), started + 55000, 200, 400)
  assert.equal(quizSecondsLeft(reopened, 400), 5)
  assert.equal(quizSecondsLeft(reopened, 6000), 0)
})

test('an expired quiz submits on activation only once and captures enabled answers', () => {
  const expiry = Date.parse('2026-12-10T10:01:00Z')
  const deadline = quizDeadline(new Date(expiry).toISOString(), expiry + 1000, 300, 400)
  const fields = [{ disabled: false }, { disabled: false }]
  let submissions = 0
  const form = {
    requestSubmit() {
      assert.ok(fields.every(field => !field.disabled))
      submissions += 1
    },
    querySelectorAll: () => fields,
  }
  const submitted = { current: false }
  for (const observation of [400, 450, 900]) {
    if (quizSecondsLeft(deadline, observation) === 0) submitExpiredQuiz(form, submitted)
  }
  assert.equal(submissions, 1)
  assert.ok(fields.every(field => field.disabled))
})

test('payment verification uses the Indian calendar date', () => {
  assert.equal(dateInIndia('2026-12-09T19:30:00Z'), '10 December 2026')
  assert.equal(dateInIndia('2026-12-09'), '9 December 2026')
})

test('backup captures each platform image reference and accepts legacy dumps', async () => {
  const { referencedPlatformImages } = await import('../scripts/backup-archive.mjs')
  assert.deepEqual(await referencedPlatformImages([]), [])
  const header = 'COPY public.platform_settings (singleton, logo_path, dark_logo_path, qr_path) FROM stdin;'
  assert.deepEqual(await referencedPlatformImages([header, 't\tlogo/1.png\t\\N\tqr/2.webp', '\\.']), ['logo/1.png', 'qr/2.webp'])
  await assert.rejects(referencedPlatformImages([header, 't\tlogo/1.png']), /Incomplete/)
})

test('short dates show the year only when it is not this one, by the India calendar', () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  assert.equal(shortDate('2026-12-11T06:00:00Z', now), '11 Dec')
  assert.equal(shortDate('2025-12-11T06:00:00Z', now), '11 Dec 2025')
  // 18:30 UTC is midnight in India: the next day, and here the next year.
  assert.equal(shortDate('2025-12-31T18:29:00Z', now), '31 Dec 2025')
  assert.equal(shortDate('2025-12-31T18:30:00Z', now), '1 Jan')
  assert.equal(shortDate('2026-12-31T18:30:00Z', now), '1 Jan 2027')
})
