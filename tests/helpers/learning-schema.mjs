import { readFile, readdir } from 'node:fs/promises'

export async function applyLearningMigrations(db, beforeMigration) {
  await db.exec(`
    create schema auth;
    create schema storage;
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb,
      banned_until timestamptz, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id));
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable
      as $$ select jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
    grant usage on schema auth, storage to authenticated, anon;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text references storage.buckets(id), name text, owner_id text, created_at timestamptz not null default now(), metadata jsonb not null default '{}');
    create function storage.allow_only_operation(operation text) returns boolean language sql stable
      as $$ select coalesce(current_setting('request.storage_operation',true)=operation,false) $$;
    create function storage.allow_any_operation(operations text[]) returns boolean language sql stable
      as $$ select coalesce(current_setting('request.storage_operation',true)=any(operations),false) $$;
    alter table storage.objects enable row level security;
    grant select, insert, update, delete on storage.objects to authenticated, anon;
  `)
  const migrations = new URL('../../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    if (beforeMigration) await beforeMigration(file)
    const migration = new URL(file, migrations)
    await db.exec(await readFile(migration, 'utf8'))
  }
}
