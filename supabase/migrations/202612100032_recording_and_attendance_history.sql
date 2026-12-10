-- A recording stops granting Drive access when its lesson leaves publication.
create or replace function public.drive_sharing_to_remove()
returns table (learner_id uuid, learner_name text, learner_email text, lesson_id uuid, lesson_title text,
  course_id uuid, course_title text, recording_url text, recording_key text, ended_at timestamptz, end_reason text)
language sql stable security definer set search_path = '' as $$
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
    select r.lesson_id,r.course_id,r.title,r.url,r.special,r.file_key,r.recorded_at as confirmed_at,r.retired_at,r.retirement_reason
    from recording_periods r where r.file_key is not null and r.retired_at is not null
    union all
    select l.id,l.course_id,l.title,l.drive_url,l.is_special,live.file_key,
      coalesce(r.recorded_at,'-infinity'::timestamptz),null,null
    from public.lessons l cross join lateral (select public.drive_recording_key(l.drive_url) as file_key) live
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
    select e.*,least(e.closed_at,e.retired_at) as stops_at,
      case when e.retired_at=least(e.closed_at,e.retired_at) then e.retirement_reason else e.reason end as stop_reason
    from entitlements e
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
$$;

-- Attendance eligibility uses the entitlement windows at the session start.
create or replace function public.has_meet_session_access(course uuid, lesson uuid, learner uuid, session_date timestamptz, special boolean)
returns boolean language sql stable set search_path = '' as $$
  with grants as (
    select e.learner_id,e.granted_at,e.expires_at,e.revoked_at from public.course_enrolments e
    where e.course_id=course and e.learner_id=learner
    union all
    select h.learner_id,h.granted_at,h.expires_at,h.revoked_at from public.course_access_history h
    where h.course_id=course and h.learner_id=learner
  )
  select exists (
    select from grants e join public.profiles p on p.id=e.learner_id
    where e.granted_at<=session_date and (e.revoked_at is null or e.revoked_at>session_date)
      and (e.expires_at is null or e.expires_at>session_date) and p.deactivated_at is null
      and (not special or exists (select from public.special_lesson_access a
        where a.lesson_id=lesson and a.learner_id=learner and a.course_granted_at=e.granted_at
          and a.starts_at<=session_date and a.expires_at>session_date
          and (a.revoked_at is null or a.revoked_at>session_date)))
  );
$$;

create or replace function public.course_attendance_roster(course uuid, lesson uuid)
returns table(learner_id uuid,present boolean,marked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with candidates as (
    select e.learner_id from public.course_enrolments e where e.course_id=course
    union
    select h.learner_id from public.course_access_history h where h.course_id=course
    union
    select a.learner_id from public.course_attendance a where a.course_id=course and a.lesson_id=lesson
  )
  select e.learner_id,a.present,a.marked_at from candidates e
  join public.lessons l on l.course_id=course and l.id=lesson and l.meet_url is not null
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and (a.learner_id is not null or (l.published
    and public.has_meet_session_access(course,lesson,e.learner_id,coalesce(l.session_starts_at,now()),l.is_special)));
$$;
