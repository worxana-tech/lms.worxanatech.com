create table public.staff_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  subject_id uuid not null,
  resource text not null,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  recorded_at timestamptz not null default now(),
  changes jsonb not null default '{}'::jsonb
);
create index staff_audit_recent on public.staff_audit_log (recorded_at desc, id);
alter table public.staff_audit_log enable row level security;
revoke all on public.staff_audit_log from public, anon, authenticated;
grant select on public.staff_audit_log to authenticated;
create policy owner_reads_audit on public.staff_audit_log for select to authenticated
  using ((select public.is_super_admin()));

create function public.capture_staff_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_change jsonb;
  after_change jsonb;
  summary jsonb;
  subject uuid;
begin
  if tg_op <> 'INSERT' then before_change := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then after_change := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and before_change = after_change then return new; end if;
  if tg_table_name = 'profiles' and before_change ->> 'role' = after_change ->> 'role' then return new; end if;
  subject := coalesce(after_change ->> 'id', before_change ->> 'id', after_change ->> 'course_id', before_change ->> 'course_id')::uuid;
  select coalesce(jsonb_agg(k order by k), '[]'::jsonb) into summary
  from jsonb_object_keys(coalesce(before_change,'{}'::jsonb) || coalesce(after_change,'{}'::jsonb)) keys(k)
  where before_change -> k is distinct from after_change -> k;
  insert into public.staff_audit_log(actor_id, subject_id, resource, operation, changes)
    values (auth.uid(), subject, tg_table_name, tg_op, jsonb_strip_nulls(jsonb_build_object(
      'fields', summary, 'before', coalesce(before_change -> 'role', before_change -> 'status', before_change -> 'published'),
      'after', coalesce(after_change -> 'role', after_change -> 'status', after_change -> 'published')
    )));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.capture_staff_change() from public;
create trigger course_staff_audit after insert or update or delete on public.courses
  for each row execute function public.capture_staff_change();
create trigger lesson_staff_audit after insert or update or delete on public.lessons
  for each row execute function public.capture_staff_change();
create trigger quiz_staff_audit after insert or update or delete on public.course_quizzes
  for each row execute function public.capture_staff_change();
create trigger question_staff_audit after insert or update or delete on public.quiz_questions
  for each row execute function public.capture_staff_change();
create trigger profile_staff_audit after update of role on public.profiles
  for each row execute function public.capture_staff_change();

create function public.set_account_role(account_email text, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  perform pg_advisory_xact_lock(271216005);
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode = '42501'; end if;
  if new_role is null or new_role not in ('learner','admin','super_admin') then
    raise exception 'Invalid role' using errcode = '22023';
  end if;
  select p.id into target from public.profiles p join auth.users u on p.id = u.id
    where u.email = lower(btrim(account_email)) and u.email_confirmed_at is not null;
  if target is null then raise exception 'Verified account not found' using errcode = 'P0002'; end if;
  if target = auth.uid() then raise exception 'Use another Super Admin to change your own role' using errcode = '22023'; end if;
  update public.profiles set role = new_role where id = target;
end;
$$;
revoke all on function public.set_account_role(text,text) from public;
grant execute on function public.set_account_role(text,text) to authenticated;

alter table public.courses add column free_enrolment boolean not null default false,
  add constraint free_course_has_no_price check (not free_enrolment or price_paise is null);
grant insert (free_enrolment), update (free_enrolment) on public.courses to authenticated;

create function public.join_free_course(course uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if not exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = actor and p.role = 'learner' and u.email_confirmed_at is not null
  ) then raise exception 'Verified learner account required' using errcode = '42501'; end if;
  perform 1 from public.courses where id = course and status = 'published' and free_enrolment for share;
  if not found then raise exception 'Free enrolment is unavailable' using errcode = '22023'; end if;
  insert into public.course_enrolments (course_id,learner_id,granted_by,grant_reason)
    values (course,actor,actor,'Free self-enrolment') on conflict do nothing;
end;
$$;
revoke all on function public.join_free_course(uuid) from public;
grant execute on function public.join_free_course(uuid) to authenticated;
