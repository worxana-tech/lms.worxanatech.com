-- Public images are immutable. Only staff can create a new object in their own folder.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('course-media','course-media',true,2097152,array['image/png','image/jpeg','image/webp']);
create policy course_media_upload on storage.objects for insert to authenticated
with check (bucket_id='course-media' and public.is_course_staff()
  and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$'));

-- A directory is also used for learner search. Account-wide access requires a Super Admin.
create function public.workspace_people(search text, page_offset integer, course uuid, all_roles boolean)
returns table(id uuid,full_name text,email text,deactivated_at timestamptz,account_role text,course_count bigint,last_active timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id,left(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),120),u.email::text,p.deactivated_at,p.role::text,
    (select count(*) from public.course_enrolments e where e.learner_id=p.id and e.revoked_at is null
      and (e.expires_at is null or e.expires_at>now())),
    greatest(u.last_sign_in_at,(select max(l.viewed_at) from public.lesson_progress l where l.learner_id=p.id),
      (select max(q.submitted_at) from public.quiz_attempts q where q.learner_id=p.id))
  from public.profiles p join auth.users u on u.id=p.id
  where (select public.is_course_staff()) and (case when all_roles then (select public.is_super_admin()) else p.role='learner' end)
    and strpos(lower(concat_ws(' ',u.email,u.raw_user_meta_data->>'full_name',p.role)), lower(left(coalesce(search,''),254)))>0
    and (course is null or exists (select from public.course_enrolments e where e.course_id=course and e.learner_id=p.id))
  order by u.email,p.id limit 26 offset greatest(page_offset,0);
$$;

create index if not exists audit_subject_recent on public.staff_audit_log(subject_id,recorded_at desc);
create function public.workspace_course_stats()
returns table(course_id uuid,lesson_count bigint,learner_count bigint,edited_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id,
    (select count(*) from public.lessons l where l.course_id=c.id and l.archived_at is null),
    (select count(*) from public.course_enrolments e where e.course_id=c.id and e.revoked_at is null
      and (e.expires_at is null or e.expires_at>now())),
    (select max(a.recorded_at) from public.staff_audit_log a where a.subject_id=c.id)
  from public.courses c where (select public.is_course_staff());
$$;

-- Exclude the full set, independent of the dashboard's order pagination and row limits.
create function public.suggestion_exclusions() returns uuid[]
language sql stable security invoker set search_path = '' as $$
  select array(
    select course_id from public.course_enrolments where learner_id=auth.uid()
    union select course_id from public.course_orders where learner_id=auth.uid() and status in ('pending','paid','approved')
    union select course_id from public.batch_waitlist where learner_id=auth.uid()
  );
$$;
revoke all on function public.workspace_people(text,integer,uuid,boolean),public.workspace_course_stats(),public.suggestion_exclusions() from public,anon;
grant execute on function public.workspace_people(text,integer,uuid,boolean),public.workspace_course_stats(),public.suggestion_exclusions() to authenticated;
