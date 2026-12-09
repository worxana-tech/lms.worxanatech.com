alter table public.courses add column description text not null default '' check (char_length(description) <= 12000),
  add column category text not null default '' check (char_length(category) <= 100),
  add column level text not null default '' check (level in ('','beginner','intermediate','advanced')),
  add column duration_minutes integer check (duration_minutes between 1 and 10000),
  add column prerequisites text not null default '' check (char_length(prerequisites) <= 4000),
  add column outcomes text not null default '' check (char_length(outcomes) <= 4000),
  add column thumbnail_url text check (char_length(thumbnail_url) <= 1000 and thumbnail_url ~ '^https://[^/@[:space:]]+(/|$)'),
  add column instructor text not null default '' check (char_length(instructor) <= 150);
grant insert (description,category,level,duration_minutes,prerequisites,outcomes,thumbnail_url,instructor),
  update (description,category,level,duration_minutes,prerequisites,outcomes,thumbnail_url,instructor)
  on public.courses to authenticated;

alter table public.lessons add column session_starts_at timestamptz,
  add constraint scheduled_session_has_link check (session_starts_at is null or meet_url is not null);
grant insert (session_starts_at), update (session_starts_at) on public.lessons to authenticated;
create index lessons_upcoming_sessions on public.lessons(session_starts_at) where published and session_starts_at is not null;

create table public.learner_notifications (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('account','enrolment','payment','assessment')),
  entity_id uuid,
  message text not null,
  created_at timestamptz not null default now()
);
create index learner_notification_feed on public.learner_notifications(learner_id,created_at desc,id);
alter table public.learner_notifications enable row level security;
revoke all on public.learner_notifications from public, anon, authenticated;
grant select on public.learner_notifications to authenticated;
create policy own_notification_feed on public.learner_notifications for select to authenticated
  using (learner_id=(select auth.uid()) and (select public.is_active_account()));

create function public.notify_learner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='profiles' then
    insert into public.learner_notifications(learner_id,kind,message) values (new.id,'account','Your Worxana account was created.');
  elsif tg_table_name='course_enrolments' then
    if new.revoked_at is null then
      insert into public.learner_notifications(learner_id,kind,entity_id,message)
        values (new.learner_id,'enrolment',new.course_id,'Course access is ready.');
    end if;
  elsif tg_table_name='course_orders' then
    if new.status is distinct from old.status and new.status in ('paid','failed','cancelled','refunded') then
      insert into public.learner_notifications(learner_id,kind,entity_id,message) values (new.learner_id,'payment',new.id,
        case new.status when 'paid' then 'Worxana confirmed your payment. Course access is awaiting approval.'
          when 'failed' then 'Your order was marked as a failed payment.'
          when 'refunded' then 'Worxana recorded a full refund.' else 'Your order was cancelled.' end);
    end if;
  elsif tg_table_name='quiz_attempts' then
    insert into public.learner_notifications(learner_id,kind,entity_id,message) values (new.learner_id,'assessment',new.course_id,
      case when new.passed then 'Your quiz was scored and you passed.' else 'Your quiz was scored. Review the results before your next attempt.' end);
  end if;
  return new;
end;
$$;
revoke all on function public.notify_learner() from public, anon, authenticated;
create trigger notify_account_created after insert on public.profiles for each row execute function public.notify_learner();
create trigger notify_enrolment after insert or update of revoked_at on public.course_enrolments for each row execute function public.notify_learner();
create trigger notify_payment_status after update of status on public.course_orders for each row execute function public.notify_learner();
create trigger notify_quiz_result after insert on public.quiz_attempts for each row execute function public.notify_learner();

create function public.learner_course_overview()
returns table (course_id uuid, title text, granted_at timestamptz, total_lessons bigint, completed_lessons bigint,
  continue_lesson uuid, quiz_pending boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,c.title,e.granted_at,stats.total,stats.completed,coalesce(recent.lesson_id,first_lesson.id),
    coalesce(q.published and attempts.count < q.attempt_limit and not attempts.passed,false)
  from public.course_enrolments e join public.courses c on c.id=e.course_id
  left join public.course_quizzes q on q.course_id=c.id
  cross join lateral (
    select count(*) total,count(p.completed_at) completed from public.lessons l
    left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=e.learner_id
    where l.course_id=c.id and l.published
  ) stats
  cross join lateral (
    select count(*) count,coalesce(bool_or(a.passed),false) passed from public.quiz_attempts a
    where a.course_id=c.id and a.learner_id=e.learner_id
  ) attempts
  left join lateral (
    select p.lesson_id from public.lesson_progress p join public.lessons l on l.id=p.lesson_id
    where p.course_id=c.id and p.learner_id=e.learner_id and l.published
    order by p.viewed_at desc,p.lesson_id limit 1
  ) recent on true
  left join lateral (
    select l.id from public.lessons l where l.course_id=c.id and l.published order by l.position,l.id limit 1
  ) first_lesson on true
  where public.is_active_account() and e.learner_id=auth.uid() and e.revoked_at is null and c.status='published';
$$;
revoke all on function public.learner_course_overview() from public, anon, authenticated;
grant execute on function public.learner_course_overview() to authenticated;

create function public.staff_learning_summary() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('active_learners',(
    select count(distinct e.learner_id) from public.course_enrolments e join public.profiles p on p.id=e.learner_id
    where e.revoked_at is null and p.deactivated_at is null and p.role='learner'
  ),'certificates',(select count(*) from public.course_certificates), 'upcoming_sessions',(
    select count(*) from public.lessons l join public.courses c on c.id=l.course_id
    where l.published and c.status='published' and l.session_starts_at >= now()
  )) where public.is_course_staff();
$$;
revoke all on function public.staff_learning_summary() from public, anon, authenticated;
grant execute on function public.staff_learning_summary() to authenticated;

-- Profile photos are private, and the file key is independent of editable user metadata.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('profile-photos','profile-photos',false,2097152,array['image/jpeg','image/png','image/webp']);
create policy own_profile_photo on storage.objects for all to authenticated
  using (bucket_id='profile-photos' and name=(select auth.uid())::text and (select public.is_active_account()))
  with check (bucket_id='profile-photos' and name=(select auth.uid())::text and (select public.is_active_account()));
