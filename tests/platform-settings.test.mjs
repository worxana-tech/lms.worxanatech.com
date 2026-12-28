import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { defaults, sections } from '../lib/platform-fields.js'
import { paymentDetails } from '../lib/platform-payment.js'
import { socialError } from '../lib/social-links.js'

const db = new PGlite()
const id = n => '00000000-0000-4000-9400-00000000000' + n
const [owner, admin, learner] = [1, 2, 3].map(id)
before(async () => {
  await applyLearningMigrations(db)
  for (const [i, role] of ['super_admin', 'admin', 'learner'].entries()) {
    await db.query('insert into auth.users (id,email,email_confirmed_at) values ($1,$2,now())', [id(i + 1), role + '@example.invalid'])
    await db.query('update public.profiles set role=$2 where id=$1', [id(i + 1), role])
  }
})
after(() => db.close())
async function as(user, query) {
  await db.exec(user ? 'set role authenticated' : 'set role anon')
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || ''])
    return await query()
  } finally { await db.exec('reset role') }
}
const save = (user, changes) => as(user, () => db.query('select public.save_platform_settings($1::jsonb) as old', [JSON.stringify(changes)]))

test('one public row preserves the original site and leaves deployment UPI fields empty', async () => {
  const { rows } = await as(null, () => db.query('select * from public.platform_settings'))
  assert.equal(rows.length, 1)
  const { id: subject, singleton, ...values } = rows[0]
  assert.ok(subject && singleton)
  assert.deepEqual(values, defaults)
  assert.equal(values.legal_name, 'Worxana Technologies LLP')
  assert.equal(values.hero_headline, 'Build skills for what’s next.')
  assert.equal(values.support_email, 'info@worxanatech.com')
  assert.equal(values.upi_vpa, null)
  assert.equal(values.upi_name, null)
  assert.deepEqual(paymentDetails(values, {}), {})
  assert.equal(paymentDetails(values, { UPI_PAYEE_VPA: 'fixture@bank' }).image, null)
  assert.equal(paymentDetails({ ...values, upi_vpa: 'test@bank', qrUrl: '/new', qr_path: 'new' }, { UPI_PAYEE_VPA: 'fixture@bank' }).vpa, 'test@bank')
})

test('guests, learners and Admins cannot edit settings or bypass the audited RPC', async () => {
  for (const user of [null, learner, admin]) {
    await assert.rejects(save(user, { short_name: 'Forbidden' }), { code: '42501' })
    await assert.rejects(as(user, () => db.exec("update public.platform_settings set short_name='Forbidden'")), { code: '42501' })
  }
  await save(owner, { short_name: 'Centre' })
  await save(owner, { short_name: 'Centre' })
  const { rows } = await db.query("select actor_id,subject_id,changes from public.staff_audit_log where resource='platform_settings'")
  assert.equal(rows.length, 1)
  assert.equal(rows[0].actor_id, owner)
  assert.deepEqual(rows[0].changes.fields, ['short_name'])
  assert.equal((await db.query('select short_name from public.platform_settings where id=$1', [rows[0].subject_id])).rows[0].short_name, 'Centre')
})

test('settings enforce required fields, lengths, contact, tax, UPI and hero formats in PostgreSQL', async () => {
  for (const key of ['short_name', 'legal_name', 'support_email']) {
    for (const value of ['', null, '   ']) await assert.rejects(save(owner, { [key]: value }), { code: '22023' })
  }
  for (const [key,, max] of Object.values(sections).flat()) {
    await assert.rejects(save(owner, { [key]: 'x'.repeat(max + 1) }), { code: '22023' })
  }
  for (const patch of [{ support_email: 'bad' }, { invoice_email: 'a@b' }, { support_phone: '+44 1234567890' },
    { invoice_gstin: '012345678901234' }, { upi_vpa: 'not an id' }, { hero_highlight: 'Build' },
    { hero_headline: null }, { singleton: 'false' }, { unknown: 'x' }]) {
    await assert.rejects(save(owner, patch), { code: '22023' })
  }
  await save(owner, { support_phone: '+91 91234 56789', invoice_gstin: '37ABCDE1234F1Z5', upi_vpa: 'test@bank', hero_highlight: null })
})

test('only a Super Admin can set the social addresses, and only real ones are accepted', async () => {
  const read = async () => (await db.query('select social_linkedin,social_instagram,social_youtube,social_facebook from public.platform_settings')).rows[0]
  const none = { social_linkedin: null, social_instagram: null, social_youtube: null, social_facebook: null }
  const good = { social_linkedin: 'https://www.linkedin.com/company/example', social_instagram: 'https://instagram.com/example',
    social_youtube: 'https://youtu.be/example', social_facebook: 'https://www.facebook.com/example' }
  assert.deepEqual(await read(), none)
  for (const [field, value] of Object.entries(good)) {
    assert.equal(socialError(field, value), null)
    for (const user of [null, learner, admin]) await assert.rejects(save(user, { [field]: value }), { code: '42501' })
    await save(owner, { [field]: value })
    await save(owner, { [field]: value + '-new' })
    assert.equal((await read())[field], value + '-new')
    const host = new URL(value).host
    for (const bad of ['http://' + host + '/a', 'javascript:alert(1)', 'https://example.org/a', 'https://' + host + '.example.org/',
      'https://example.org/' + host, 'https://user@' + host + '/a', 'https://' + host + '@example.org/', 'https://' + host + '/a b',
      'https://' + host + '/"onclick="x', 'https://not' + host.replace('www.', '') + '/a', ' ' + value, value + '\n', host + '/a', '']) {
      if (bad) assert.ok(socialError(field, bad), 'form accepts ' + JSON.stringify(bad))
      await assert.rejects(save(owner, { [field]: bad }), { code: '22023' }, 'database accepts ' + JSON.stringify(bad))
    }
    assert.equal((await read())[field], value + '-new')
  }
  const filled = await read()
  await save(owner, { footer_line: 'Another section' })
  assert.deepEqual(await read(), filled)
  for (const field of Object.keys(good)) await save(owner, { [field]: null })
  assert.deepEqual(await read(), none)
})

test('platform media allow only Super Admin image uploads and protect referenced objects', async () => {
  const [bucket] = (await db.query("select * from storage.buckets where id='platform-media'")).rows
  assert.equal(bucket.public, true)
  assert.equal(bucket.file_size_limit, 2097152)
  assert.deepEqual(bucket.allowed_mime_types, ['image/png', 'image/jpeg', 'image/webp'])
  const path = 'logo/' + id(5) + '.png'
  const upload = (user, name = path, mimetype = 'image/png', size = 1024) => as(user, () =>
    db.query("insert into storage.objects(bucket_id,name,metadata) values ('platform-media',$1,$2)", [name, JSON.stringify({ mimetype, size })]))
  for (const user of [null, admin, learner]) await assert.rejects(upload(user), { code: '42501' })
  await assert.rejects(upload(owner, path, 'image/svg+xml'), { code: '42501' })
  await assert.rejects(upload(owner, path + '.svg'), { code: '42501' })
  await assert.rejects(upload(owner, path, 'image/png', 1048577), { code: '42501' })
  await assert.rejects(save(owner, { logo_path: path }), { code: 'P0002' })
  await upload(owner)
  await upload(owner, 'dark_logo/' + id(6) + '.jpg', 'image/jpeg')
  await upload(owner, 'qr/' + id(7) + '.webp', 'image/webp', 2097152)
  await save(owner, { logo_path: path })
  const remove = user => as(user, () => db.query("delete from storage.objects where bucket_id='platform-media' and name=$1 returning name", [path]))
  assert.equal((await remove(owner)).rows.length, 0)
  assert.equal((await save(owner, { logo_path: null })).rows[0].old.logo_path, path)
  assert.equal((await remove(admin)).rows.length, 0)
  assert.equal((await remove(owner)).rows.length, 1)
})
