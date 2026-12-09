import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const existing = '00000000-0000-4000-8000-000000000001'
const registered = '00000000-0000-4000-8000-000000000002'
const missing = '00000000-0000-4000-8000-000000000003'

before(async () => {
  await db.exec(`
    create schema auth;
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
  `)
  await db.query('insert into auth.users (id) values ($1)', [existing])
  const migration = new URL('../supabase/migrations/202612090001_foundation.sql', import.meta.url)
  await db.exec(await readFile(migration, 'utf8'))
  await db.query('insert into auth.users values ($1, $2)', [registered, '{"role":"super_admin"}'])
  await db.exec(`
    insert into public.courses (title, status) values
      ('Draft course', 'draft'),
      ('Published course', 'published'),
      ('Unpublished course', 'unpublished'),
      ('Archived course', 'archived');
    insert into public.courses (title) values ('Default status');
  `)
})

after(() => db.close())

async function withRole(role, userId, check) {
  await db.exec(`set role ${role}`)
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId])
    await check()
  } finally {
    await db.exec('reset role')
  }
}

test('backfills existing users and ignores role metadata on new registration', async () => {
  const { rows } = await db.query('select id, role from public.profiles order by id')
  assert.deepEqual(rows, [
    { id: existing, role: 'learner' },
    { id: registered, role: 'learner' },
  ])
})

test('authenticated readers see their own profile and direct lookups of another profile return no rows', async () => {
  await withRole('authenticated', registered, async () => {
    assert.deepEqual((await db.query('select id from public.profiles')).rows, [{ id: registered }])
    const otherProfile = await db.query('select id from public.profiles where id=$1', [existing])
    assert.deepEqual(otherProfile.rows, [])
  })
})

test('missing identity, unknown identity and anonymous access cannot disclose profiles', async () => {
  for (const userId of ['', missing]) {
    await withRole('authenticated', userId, async () => {
      assert.deepEqual((await db.query('select id from public.profiles')).rows, [])
    })
  }
  await withRole('anon', '', async () => {
    await assert.rejects(db.query('select id from public.profiles'), { code: '42501' })
  })
})

test('anonymous and signed-in readers see published courses only, even without a status filter', async () => {
  for (const role of ['anon', 'authenticated']) {
    await withRole(role, registered, async () => {
      assert.deepEqual((await db.query('select title from public.courses')).rows, [{ title: 'Published course' }])
    })
  }
})

test('unpublishing removes a course from subsequent public reads', async () => {
  await db.exec("update public.courses set status = 'unpublished' where title = 'Published course'")
  try {
    await withRole('anon', '', async () => {
      assert.deepEqual((await db.query('select title from public.courses')).rows, [])
    })
  } finally {
    await db.exec("update public.courses set status = 'published' where title = 'Published course'")
  }
})

test('client roles cannot write, delete, or truncate courses or profiles', async () => {
  const statements = [
    "insert into public.profiles (id, role) values (gen_random_uuid(), 'super_admin')",
    "update public.profiles set role = 'super_admin'",
    'delete from public.profiles',
    'truncate public.profiles',
    "insert into public.courses (title, status) values ('Injected course', 'published')",
    "update public.courses set status = 'published'",
    'delete from public.courses',
    'truncate public.courses',
  ]
  for (const role of ['anon', 'authenticated']) {
    await withRole(role, registered, async () => {
      for (const statement of statements) {
        await assert.rejects(db.query(statement), { code: '42501' }, statement)
      }
    })
  }
})

test('database rejects invalid role, invalid course status and whitespace-only titles', async () => {
  await assert.rejects(db.query("update public.profiles set role = 'owner'"), { code: '23514' })
  await assert.rejects(db.query("insert into public.courses (title, status) values ('Course', 'public')"), { code: '23514' })
  for (const title of ['', '  ', '\t\r\n ']) {
    await assert.rejects(db.query('insert into public.courses (title) values ($1)', [title]), { code: '23514' })
  }
})

test('deleting an Auth user cannot silently discard an existing profile', async () => {
  await assert.rejects(db.query('delete from auth.users where id = $1', [existing]), {
    constraint: 'profiles_id_fkey',
  })
  assert.deepEqual((await db.query('select id from public.profiles where id = $1', [existing])).rows, [
    { id: existing },
  ])
})
