-- Course schedule rules, part 1: chosen per course by an Admin or Super Admin.
--
-- NULL means "not chosen yet". A new course cannot be published until every rule is set.
-- At run time a NULL behaves exactly as the platform did before these rules existed, so
-- courses published earlier keep working unchanged until an admin fills the gaps in.

alter table public.courses
  add column language text check (language is null or char_length(btrim(language)) between 1 and 40),
  add column weekly_effort_hours numeric(4,1) check (weekly_effort_hours is null or weekly_effort_hours between 0.5 and 80),
  add column lesson_order text check (lesson_order in ('free','sequential')),
  add column lesson_release text check (lesson_release in ('all','date','days')),
  add column join_window_minutes integer check (join_window_minutes between 0 and 1440),
  add column recording_access text check (recording_access in ('access','days')),
  add column recording_days integer check (recording_days between 1 and 3650),
  add column access_mode text check (access_mode in ('days','date')),
  add column access_until timestamptz,
  add column after_expiry text check (after_expiry in ('results','read')),
  add constraint courses_recording_window_check check (recording_access is distinct from 'days' or recording_days is not null),
  add constraint courses_access_until_required check (access_mode is distinct from 'date' or access_until is not null);

-- Courses that already exist keep today's behaviour: lessons in any order, all released at
-- once, recordings until access ends, access measured in days, and nothing kept after it ends.
alter table public.courses disable trigger user;
update public.courses set lesson_order='free', lesson_release='all', recording_access='access',
  access_mode='days', after_expiry='results';
alter table public.courses enable trigger user;

grant select (language, weekly_effort_hours, lesson_order, lesson_release, join_window_minutes, recording_access,
  recording_days, access_mode, access_until, after_expiry) on public.courses to anon, authenticated;
grant insert (language, weekly_effort_hours, lesson_order, lesson_release, join_window_minutes, recording_access,
  recording_days, access_mode, access_until, after_expiry, default_access_days) on public.courses to authenticated;
grant update (language, weekly_effort_hours, lesson_order, lesson_release, join_window_minutes, recording_access,
  recording_days, access_mode, access_until, after_expiry, default_access_days) on public.courses to authenticated;

-- Per-lesson release: a date and time, or a number of days after the learner enrols.
-- Which one applies is the course's lesson_release choice; a blank value means "no wait".
alter table public.lessons
  add column release_at timestamptz,
  add column release_after_days integer check (release_after_days between 0 and 3650);
grant select (release_at, release_after_days) on public.lessons to authenticated;
grant insert (release_at, release_after_days) on public.lessons to authenticated;
grant update (release_at, release_after_days) on public.lessons to authenticated;

-- Live sessions saved by staff need an end time from now on. Sessions saved earlier keep the
-- one-hour assumption until someone edits their times.
create function public.require_session_end() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user='authenticated' and new.session_starts_at is not null and new.session_ends_at is null then
    raise exception 'A live session needs an end time' using errcode='22023';
  end if;
  return new;
end;
$$;
create trigger require_session_end before insert or update of session_starts_at, session_ends_at on public.lessons
  for each row execute function public.require_session_end();
revoke all on function public.require_session_end() from public, anon, authenticated;

-- What still has to be chosen before a course can be published.
create or replace function public.course_setup_problems(c public.courses) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when c.language is null then 'Course language' end,
    case when c.duration_minutes is null then 'Total hours' end,
    case when c.weekly_effort_hours is null then 'Weekly effort' end,
    case when c.lesson_order is null then 'Lesson order' end,
    case when c.lesson_release is null then 'How lessons are released' end,
    case when c.join_window_minutes is null then 'When the Join button appears' end,
    case when c.recording_access is null then 'How long recordings stay available' end,
    case when c.access_mode is null then 'Access period' end,
    case when c.access_mode='date' and c.access_until<=now() then 'Access end date has passed' end,
    case when c.after_expiry is null then 'What learners keep after access ends' end,
    case when c.certificate_enabled is null then 'Whether the course awards a certificate' end,
    case when c.certificate_enabled and c.certificate_lessons is null then 'Lessons needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_attendance is null then 'Live sessions needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_quiz is null then 'Quizzes needed for the certificate' end,
    case when c.certificate_enabled and c.certificate_quiz<>'none' and c.certificate_min_score is null then 'Minimum certificate score' end,
    case when c.certificate_enabled and c.certificate_issue is null then 'How certificates are issued' end,
    case when c.certificate_enabled and c.certificate_valid_months is null then 'When certificates expire' end,
    case when c.certificate_enabled and c.certificate_result_display is null then 'Score or grade on the certificate' end,
    case when c.certificate_enabled and c.certificate_result_display in ('grade','both')
      and jsonb_array_length(c.certificate_grades)=0 then 'Grade bands' end,
    case when c.certificate_enabled and c.certificate_show_hours is null then 'Course hours on the certificate' end
  ], null);
$$;

-- Drafts must be complete to publish. A course that is already live may be edited as long as
-- the edit does not open a new gap, so courses published before a rule existed keep working.
create or replace function public.guard_course_publish() returns trigger
language plpgsql set search_path = '' as $$
declare problems text[]; before_problems text[] := '{}';
begin
  if new.status='published' and current_user='authenticated' then
    problems := public.course_setup_problems(new);
    if tg_op='UPDATE' and old.status='published' then before_problems := public.course_setup_problems(old); end if;
    problems := array(select p from unnest(problems) p where p <> all(before_problems));
    if cardinality(problems)>0 then
      raise exception 'Finish the course setup before publishing: %', array_to_string(problems, ', ') using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;

-- Access for a new enrolment: a number of days from enrolment, or until a fixed date.
create or replace function public.apply_course_access_default() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.expires_at is null then
    select case when c.access_mode='date' then c.access_until
      else new.granted_at + make_interval(days => c.default_access_days) end
      into new.expires_at from public.courses c where c.id=new.course_id;
    if new.expires_at <= new.granted_at then
      raise exception 'The access period for this course has already ended' using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;

-- Whether a lesson is open for a learner right now: release time and lesson order.
-- After access ends (read-only courses) the release check uses the moment access ended,
-- and lesson order no longer applies. Special lessons have their own access windows.
create function public.lesson_gate(course uuid, lesson uuid, learner uuid)
returns table(is_open boolean, reason text, opens_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select not (r.held or o.held), case when r.held then 'release' when o.held then 'order' end, case when r.held then r.at end
  from public.lessons l
  join public.courses c on c.id=l.course_id
  join public.course_enrolments e on e.course_id=l.course_id and e.learner_id=learner and e.revoked_at is null
  cross join lateral (select e.expires_at is not null and e.expires_at<=now() as ended) k
  cross join lateral (select case
      when l.is_special then null
      when c.lesson_release='date' then l.release_at
      when c.lesson_release='days' and l.release_after_days is not null
        then e.granted_at + make_interval(days => l.release_after_days)
    end as at) r0
  cross join lateral (select r0.at is not null and r0.at > case when k.ended then e.expires_at else now() end as held, r0.at) r
  cross join lateral (select c.lesson_order='sequential' and not l.is_special and not k.ended and exists (
      select from public.lessons p where p.course_id=l.course_id and p.published and p.archived_at is null and not p.is_special
        and (p.position,p.id) < (l.position,l.id)
        and not exists (select from public.lesson_progress g where g.learner_id=learner and g.lesson_id=p.id
          and g.completed_at is not null and (p.session_starts_at is null or g.completed_at>=p.session_starts_at))
    ) as held) o
  where l.id=lesson and l.course_id=course;
$$;

create or replace function public.has_lesson_access(course uuid, lesson uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_course_access(course) and exists (
    select from public.lessons l where l.id=lesson and l.course_id=course and l.published and l.archived_at is null
      and (not l.is_special or exists (
        select from public.special_lesson_access a
        join public.course_enrolments e on e.course_id=a.course_id and e.learner_id=a.learner_id
        where a.lesson_id=l.id and a.learner_id=auth.uid() and a.revoked_at is null
          and a.course_granted_at=e.granted_at and a.expires_at>now()
      )))
    and coalesce((select g.is_open from public.lesson_gate(course, lesson, auth.uid()) g), false);
$$;

-- "Read-only lessons" after access ends: notes and handouts stay readable; live classes,
-- recordings, progress and quizzes end with access.
create function public.course_read_only(course uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_account() and exists (
    select from public.course_enrolments e join public.courses c on c.id=e.course_id
    where e.learner_id=auth.uid() and e.course_id=course and e.revoked_at is null and c.status='published'
      and c.after_expiry='read' and e.expires_at is not null and e.expires_at<=now());
$$;

create function public.has_lesson_read_access(course uuid, lesson uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_lesson_access(course, lesson) or (public.course_read_only(course)
    and exists (select from public.lessons l where l.id=lesson and l.course_id=course and l.published
      and l.archived_at is null and not l.is_special)
    and coalesce((select g.is_open from public.lesson_gate(course, lesson, auth.uid()) g), false));
$$;

drop policy learner_read_lessons on public.lessons;
create policy learner_read_lessons on public.lessons for select to authenticated
  using (published and public.has_lesson_read_access(course_id, id));

drop policy course_handout_access on storage.objects;
create policy course_handout_access on storage.objects for select to authenticated
  using (bucket_id='course-handouts' and ((select public.is_course_staff()) or exists (
    select 1 from public.lessons l where l.published and l.has_handout and not l.is_special
      and public.has_lesson_read_access(l.course_id, l.id)
      and storage.objects.name = l.course_id::text || '/' || l.id::text || '/' || coalesce(l.handout_version::text, 'handout') || '.pdf')));

-- The learner's lesson list, with why a lesson is not open yet and when it opens.
drop function public.learner_lesson_outline(uuid);
create function public.learner_lesson_outline(course uuid)
returns table(id uuid, title text, module_title text, "position" integer, session_starts_at timestamptz, is_special boolean,
  locked boolean, special_price_paise integer, opens_at timestamptz, expires_at timestamptz, special_access_days integer,
  course_expires_at timestamptz, held text, available_at timestamptz, session_ends_at timestamptz, release_after_days integer)
language sql stable security definer set search_path = '' as $$
  select l.id,l.title,case when gate.can_open then l.module_title end,l.position,
    case when gate.can_open then l.session_starts_at end,l.is_special,not gate.can_open,l.special_price_paise,
    case when gate.can_open then entitlement.starts_at end,
    case when gate.can_open and l.is_special then least(entitlement.expires_at,e.expires_at) end,
    case when l.is_special then l.special_access_days end,e.expires_at,
    case when gate.can_open and not g.is_open then g.reason end,
    case when gate.can_open and not g.is_open then g.opens_at end,
    case when gate.can_open then l.session_ends_at end,
    case when gate.can_open and c.lesson_release='days' then l.release_after_days end
  from public.lessons l
  join public.courses c on c.id=l.course_id
  join public.course_enrolments e on e.course_id=l.course_id and e.learner_id=auth.uid() and e.revoked_at is null
  cross join lateral (select public.has_course_access(course) as live) access
  left join lateral (
    select a.starts_at,a.expires_at from public.special_lesson_access a where a.lesson_id=l.id and a.learner_id=e.learner_id
      and a.course_granted_at=e.granted_at and a.revoked_at is null and a.expires_at>now()
    order by a.expires_at desc limit 1
  ) entitlement on l.is_special
  cross join lateral (select (not l.is_special or entitlement.expires_at is not null) and (access.live or not l.is_special) as can_open) gate
  cross join lateral public.lesson_gate(course, l.id, auth.uid()) g
  where l.course_id=course and l.published and l.archived_at is null
    and (access.live or public.course_read_only(course))
  order by l.position,l.id;
$$;

-- Recordings of live sessions: until access ends, or for a set number of days after the session.
create or replace function public.read_lesson_recording(course uuid, lesson uuid) returns text
language sql stable security definer set search_path = '' as $$
  select l.drive_url from public.lessons l join public.courses c on c.id=l.course_id
  where l.course_id=course and l.id=lesson and public.has_lesson_access(course,lesson)
    and ((not l.is_special and c.price_paise is null) or l.drive_restricted)
    and (c.recording_access is distinct from 'days' or l.session_starts_at is null
      or now() < coalesce(l.session_ends_at, l.session_starts_at + interval '1 hour') + make_interval(days => c.recording_days));
$$;

-- Marking progress: also refuses lessons that are not released yet or are out of order.
-- (has_lesson_access covers both, so record_lesson_progress needs no change.)

revoke all on function public.lesson_gate(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.course_read_only(uuid), public.has_lesson_read_access(uuid,uuid),
  public.learner_lesson_outline(uuid) from public, anon;
grant execute on function public.course_read_only(uuid), public.has_lesson_read_access(uuid,uuid),
  public.learner_lesson_outline(uuid) to authenticated;

-- Access period now lives on the Schedule tab (Admin and Super Admin). The price form still
-- calls set_course_commerce, so a blank access period there means "leave it as it is".
CREATE OR REPLACE FUNCTION public.set_course_commerce(course uuid, price integer, allow_free boolean, access_days integer, returning_kind text, returning_value integer, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare before_values public.courses%rowtype; after_values public.courses%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if allow_free is null or (access_days is not null and access_days not between 1 and 3650) or (allow_free and price is not null) or
    (price is null and returning_kind is not null) or (returning_kind='fixed' and returning_value>price) or
    reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'Check course price, access period and reason' using errcode='22023';
  end if;
  select * into before_values from public.courses where id=course for update;
  if not found then raise exception 'Course not found' using errcode='P0002'; end if;
  if (before_values.price_paise,before_values.free_enrolment,before_values.default_access_days,
      before_values.returning_price_kind,before_values.returning_price_value)
    is not distinct from (price,allow_free,coalesce(access_days,before_values.default_access_days),returning_kind,returning_value) then return; end if;
  update public.courses set price_paise=price,free_enrolment=allow_free,default_access_days=coalesce(access_days,before_values.default_access_days),
    returning_price_kind=returning_kind,returning_price_value=returning_value,
    tax_basis_points=case when price is null then 0 else tax_basis_points end where id=course returning * into after_values;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
  values (auth.uid(),course,'course_settings','UPDATE',jsonb_build_object('reason',btrim(reason),
    'before',jsonb_build_object('price_paise',before_values.price_paise,'free_enrolment',before_values.free_enrolment,
      'access_days',before_values.default_access_days,'returning_kind',before_values.returning_price_kind,
      'returning_value',before_values.returning_price_value,'tax_basis_points',before_values.tax_basis_points),
    'after',jsonb_build_object('price_paise',after_values.price_paise,'free_enrolment',after_values.free_enrolment,
      'access_days',after_values.default_access_days,'returning_kind',after_values.returning_price_kind,
      'returning_value',after_values.returning_price_value,'tax_basis_points',after_values.tax_basis_points)));
end;
$function$;

-- Recording sharing to remove also lists recordings whose window after the session has passed.
CREATE OR REPLACE FUNCTION public.drive_sharing_to_remove()
 RETURNS TABLE(learner_id uuid, learner_name text, learner_email text, lesson_id uuid, lesson_title text, course_id uuid, course_title text, recording_url text, recording_key text, ended_at timestamp with time zone, end_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with revision_states as (
    select r.lesson_id,r.course_id,r.recorded_at,r.revision_sequence,r.content->>'title' as title,
      r.content->>'drive_url' as url,coalesce((r.content->>'is_special')::boolean,false) as special,
      (r.operation='DELETE' or r.content->>'published' is distinct from 'true') as withdrawn,
      case when r.operation<>'DELETE' and r.content->>'published'='true'
        and r.content->>'drive_restricted'='true'
        and r.content->>'drive_url' like 'https://drive.google.com/%'
        then public.drive_recording_key(r.content->>'drive_url') end as file_key
    from public.lesson_revisions r where public.is_super_admin()
  ), timeline as (
    select s.*,lag(s.file_key) over history as previous_key,lag(s.special) over history as previous_special
    from revision_states s
    window history as (partition by s.lesson_id order by s.recorded_at,s.revision_sequence)
  ), recording_periods as (
    select t.*,lead(t.recorded_at) over history as retired_at,
      case when lead(t.withdrawn) over history then 'Recording removed' else 'Recording replaced' end as retirement_reason
    from timeline t where (t.file_key,t.special) is distinct from (t.previous_key,t.previous_special)
    window history as (partition by t.lesson_id order by t.recorded_at,t.revision_sequence)
  ), recordings as (
    select r.lesson_id,r.course_id,r.title,r.url,r.special,r.file_key,r.recorded_at as confirmed_at,
      case when c.status <> 'published' and r.recorded_at <= c.recording_unavailable_at
        then least(r.retired_at,c.recording_unavailable_at) else r.retired_at end as retired_at,
      case when c.status <> 'published' and r.recorded_at <= c.recording_unavailable_at
        and c.recording_unavailable_at <= r.retired_at then 'Course unpublished' else r.retirement_reason end as retirement_reason
    from recording_periods r join public.courses c on c.id=r.course_id
    where r.file_key is not null and r.retired_at is not null
    union all
    select l.id,l.course_id,l.title,l.drive_url,l.is_special,live.file_key,
      coalesce(r.recorded_at,'-infinity'::timestamptz),
      case when c.status <> 'published' then c.recording_unavailable_at end,
      case when c.status <> 'published' then 'Course unpublished' end
    from public.lessons l join public.courses c on c.id=l.course_id
    cross join lateral (select public.drive_recording_key(l.drive_url) as file_key) live
    left join recording_periods r on r.lesson_id=l.id and r.file_key=live.file_key and r.retired_at is null
    where public.is_super_admin() and l.published and l.archived_at is null
      and l.drive_restricted and l.drive_url like 'https://drive.google.com/%'
  ), grants as (
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,true as current_grant from public.course_enrolments
    union all
    select course_id,learner_id,granted_at,expires_at,revoked_at,source_order_id,false from public.course_access_history
  ), course_periods as (
    select g.*,least(g.expires_at,g.revoked_at,p.deactivated_at) as closed_at,
      case when g.expires_at=least(g.expires_at,g.revoked_at,p.deactivated_at) then 'Expired'
        when g.revoked_at=least(g.expires_at,g.revoked_at,p.deactivated_at) and exists (
          select from public.bank_payment_events b where b.order_id=g.source_order_id and b.kind='refund' and b.recorded_at=g.revoked_at
        ) then 'Refunded' else 'Removed' end as reason
    from grants g join public.profiles p on p.id=g.learner_id and p.role='learner'
    where public.is_super_admin()
  ), entitlements as (
    select e.learner_id,r.*,e.granted_at as starts_at,e.closed_at,e.current_grant,e.reason
    from course_periods e join recordings r on r.course_id=e.course_id and not r.special
    union all
    select a.learner_id,r.*,greatest(a.starts_at,e.granted_at),least(e.closed_at,a.expires_at,a.revoked_at),e.current_grant,
      case when e.closed_at=least(e.closed_at,a.expires_at,a.revoked_at) then e.reason
        when a.expires_at=least(e.closed_at,a.expires_at,a.revoked_at) then 'Expired'
        when o.status='refunded' and exists (
          select from public.bank_payment_events b where b.order_id=a.order_id and b.kind='refund' and b.recorded_at=a.revoked_at
        ) then 'Refunded' else 'Removed' end
    from public.special_lesson_access a
    join course_periods e on e.course_id=a.course_id and e.learner_id=a.learner_id and e.granted_at=a.course_granted_at
    join recordings r on r.lesson_id=a.lesson_id and r.special
    join public.course_orders o on o.id=a.order_id
  ), periods as (
    select e.*,least(e.closed_at,e.retired_at,w.window_ends) as stops_at,
      case when e.retired_at=least(e.closed_at,e.retired_at,w.window_ends) then e.retirement_reason
        when w.window_ends=least(e.closed_at,e.retired_at,w.window_ends) then 'Recording window ended'
        else e.reason end as stop_reason
    from entitlements e
    left join lateral (
      select case when c.recording_access='days' and l.session_starts_at is not null
        then coalesce(l.session_ends_at,l.session_starts_at+interval '1 hour')+make_interval(days => c.recording_days) end as window_ends
      from public.lessons l join public.courses c on c.id=l.course_id where l.id=e.lesson_id
    ) w on true
    where (e.retired_at is null or e.starts_at<e.retired_at)
      and (e.closed_at is null or greatest(e.starts_at,e.closed_at)>=e.confirmed_at)
  ), latest as (
    select distinct on (p.learner_id,p.file_key) p.* from periods p where p.stops_at<=now()
      and not exists (select from periods active where active.learner_id=p.learner_id and active.file_key=p.file_key
        and active.current_grant and active.starts_at<=now() and (active.stops_at is null or active.stops_at>now()))
    order by p.learner_id,p.file_key,p.stops_at desc,p.lesson_id
  )
  select q.learner_id,nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email::text,q.lesson_id,q.title,
    c.id,c.title,q.url,q.file_key,q.stops_at,q.stop_reason
  from latest q join public.courses c on c.id=q.course_id join auth.users u on u.id=q.learner_id
  where u.email is not null and not exists (select from public.drive_sharing_removals done
    where done.learner_id=q.learner_id and done.recording_key=q.file_key and done.ended_at=q.stops_at);
$function$;

-- Upcoming live sessions on the dashboard: only lessons the learner can open right now
-- (read-only lessons after access ends, and lessons not released yet, are left out).
create or replace function public.dashboard_sessions()
returns table(id uuid, course_id uuid, title text, course_title text, starts_at timestamptz, ends_at timestamptz, in_progress boolean)
language sql stable set search_path = '' as $$
  select l.id,l.course_id,l.title,c.title,l.session_starts_at,coalesce(l.session_ends_at,l.session_starts_at+interval '1 hour'),
    l.session_starts_at<=now()
  from public.lessons l join public.courses c on c.id=l.course_id where l.published and l.archived_at is null and c.status='published'
    and l.session_starts_at is not null and coalesce(l.session_ends_at,l.session_starts_at+interval '1 hour')>now()
    and (public.is_course_staff() or public.has_lesson_access(l.course_id,l.id))
  order by l.session_starts_at,l.id limit 10;
$$;
