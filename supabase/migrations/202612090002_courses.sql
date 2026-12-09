create function public.is_course_staff() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  );
$$;
revoke all on function public.is_course_staff() from public;
grant execute on function public.is_course_staff() to authenticated;

grant insert (title, summary, status), update (title, summary, status) on public.courses to authenticated;
create policy staff_read_courses on public.courses for select to authenticated
  using ((select public.is_course_staff()));
create policy staff_create_courses on public.courses for insert to authenticated
  with check ((select public.is_course_staff()));
create policy staff_edit_courses on public.courses for update to authenticated
  using ((select public.is_course_staff())) with check ((select public.is_course_staff()));

create table public.course_enrolments (
  course_id uuid not null references public.courses(id),
  learner_id uuid not null references public.profiles(id),
  granted_by uuid not null references public.profiles(id),
  granted_at timestamptz not null default now(),
  grant_reason text not null check (char_length(grant_reason) between 1 and 500),
  primary key (learner_id, course_id)
);
alter table public.course_enrolments enable row level security;
revoke all on public.course_enrolments from public, anon, authenticated;
grant select (course_id, learner_id) on public.course_enrolments to authenticated;
create policy own_enrolments on public.course_enrolments for select to authenticated
  using (learner_id = (select auth.uid()));

create function public.grant_course_access(course uuid, learner_email text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  target uuid;
begin
  if not exists (select 1 from public.profiles where id = actor and role = 'super_admin') then
    raise exception 'Super Admin access required' using errcode = '42501';
  end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A reason is required' using errcode = '22023';
  end if;
  select p.id into target from public.profiles p join auth.users u on u.id = p.id
    where u.email = lower(btrim(learner_email)) and u.email_confirmed_at is not null and p.role = 'learner';
  if target is null then
    raise exception 'Learner account not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.courses where id = course and status = 'published') then
    raise exception 'Publish the course before granting access' using errcode = '22023';
  end if;
  insert into public.course_enrolments (course_id, learner_id, granted_by, grant_reason)
    values (course, target, actor, btrim(reason)) on conflict do nothing;
end;
$$;
revoke all on function public.grant_course_access(uuid, text, text) from public;
grant execute on function public.grant_course_access(uuid, text, text) to authenticated;

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  title text not null check (char_length(btrim(title)) between 1 and 150),
  module_title text not null default '',
  position integer not null default 1 check (position between 1 and 9999),
  body text not null default '',
  drive_url text check (drive_url ~ '^https://drive[.]google[.]com/'),
  meet_url text check (meet_url ~ '^https://meet[.]google[.]com/'),
  has_handout boolean not null default false,
  published boolean not null default false,
  unique (course_id, id)
);
create index lessons_course_order on public.lessons (course_id, position, id);
alter table public.lessons enable row level security;
revoke all on public.lessons from public, anon, authenticated;
grant select on public.lessons to authenticated;
grant insert (course_id, title, module_title, position, body, drive_url, meet_url, published),
  update (title, module_title, position, body, drive_url, meet_url, published, has_handout)
  on public.lessons to authenticated;
create policy staff_manage_lessons on public.lessons for all to authenticated
  using ((select public.is_course_staff())) with check ((select public.is_course_staff()));
create policy learner_read_lessons on public.lessons for select to authenticated
  using (published and exists (
    select 1 from public.course_enrolments enrolment
    join public.courses course on course.id = enrolment.course_id
    where enrolment.learner_id = (select auth.uid())
      and enrolment.course_id = lessons.course_id and course.status = 'published'
  ));

create table public.lesson_progress (
  learner_id uuid not null default auth.uid(),
  course_id uuid not null,
  lesson_id uuid not null,
  viewed_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (learner_id, lesson_id),
  foreign key (learner_id, course_id) references public.course_enrolments(learner_id, course_id),
  foreign key (course_id, lesson_id) references public.lessons(course_id, id)
);
alter table public.lesson_progress enable row level security;
revoke all on public.lesson_progress from public, anon, authenticated;
grant select on public.lesson_progress to authenticated;
create policy own_progress on public.lesson_progress for select to authenticated
  using (learner_id = (select auth.uid()));

create function public.record_lesson_progress(course uuid, lesson uuid, complete boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if not exists (
    select 1 from public.course_enrolments e
    join public.courses c on c.id = e.course_id
    join public.lessons l on l.course_id = c.id
    where e.learner_id = actor and e.course_id = course and l.id = lesson
      and c.status = 'published' and l.published
  ) then
    raise exception 'Lesson access required' using errcode = '42501';
  end if;
  insert into public.lesson_progress (learner_id, course_id, lesson_id, completed_at)
    values (actor, course, lesson, case when complete then now() end)
    on conflict (learner_id, lesson_id) do update set
      viewed_at = now(),
      completed_at = coalesce(lesson_progress.completed_at, excluded.completed_at);
end;
$$;
revoke all on function public.record_lesson_progress(uuid, uuid, boolean) from public;
grant execute on function public.record_lesson_progress(uuid, uuid, boolean) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('course-handouts', 'course-handouts', false, 4194304, array['application/pdf']);

create policy staff_insert_handouts on storage.objects for insert to authenticated
  with check (bucket_id = 'course-handouts' and (select public.is_course_staff()));
create policy staff_update_handouts on storage.objects for update to authenticated
  using (bucket_id = 'course-handouts' and (select public.is_course_staff()))
  with check (bucket_id = 'course-handouts' and (select public.is_course_staff()));
create policy course_handout_access on storage.objects for select to authenticated
  using (bucket_id = 'course-handouts' and (
    (select public.is_course_staff()) or exists (
      select 1 from public.lessons l where l.has_handout
      and storage.objects.name = l.course_id::text || '/' || l.id::text || '/handout.pdf'
    )
  ));
