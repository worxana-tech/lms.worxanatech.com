-- Keep the set-based roster compatible with the audited session-time access rules.
-- Apply immediately after 202612110033 in the same transaction.
create or replace function public.course_attendance_roster(course uuid, lesson uuid)
returns table(learner_id uuid, present boolean, marked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with grants as (
    select e.learner_id,e.granted_at,e.expires_at,e.revoked_at
    from public.course_enrolments e where e.course_id=course
    union all
    select h.learner_id,h.granted_at,h.expires_at,h.revoked_at
    from public.course_access_history h where h.course_id=course
  ), candidates as (
    select g.learner_id from grants g
    union
    select a.learner_id from public.course_attendance a
    where a.course_id=course and a.lesson_id=lesson
  )
  select e.learner_id,a.present,a.marked_at from candidates e
  join public.lessons l on l.course_id=course and l.id=lesson and l.meet_url is not null
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and (a.learner_id is not null or (l.published and exists (
    select from grants g join public.profiles p on p.id=g.learner_id
    where g.learner_id=e.learner_id
      and g.granted_at<=coalesce(l.session_starts_at,now())
      and (g.revoked_at is null or g.revoked_at>coalesce(l.session_starts_at,now()))
      and (g.expires_at is null or g.expires_at>coalesce(l.session_starts_at,now()))
      and p.deactivated_at is null
      and (not l.is_special or exists (select from public.special_lesson_access s
        where s.lesson_id=lesson and s.learner_id=e.learner_id and s.course_granted_at=g.granted_at
          and s.starts_at<=coalesce(l.session_starts_at,now())
          and s.expires_at>coalesce(l.session_starts_at,now())
          and (s.revoked_at is null or s.revoked_at>coalesce(l.session_starts_at,now()))))
  )));
$$;
