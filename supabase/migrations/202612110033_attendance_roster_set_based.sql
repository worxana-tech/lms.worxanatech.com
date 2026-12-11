-- Attendance register: test each learner's session access inline instead of calling has_meet_session_access() once per
-- enrolled learner. Same rules, now one set-based semi-join; the page asks for 25 rows but the roster is built in full.
create or replace function public.course_attendance_roster(course uuid, lesson uuid)
returns table(learner_id uuid, present boolean, marked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with candidates as (
    select e.learner_id from public.course_enrolments e where e.course_id=course
    union
    select a.learner_id from public.course_attendance a where a.course_id=course and a.lesson_id=lesson
  )
  select e.learner_id,a.present,a.marked_at from candidates e
  join public.lessons l on l.course_id=course and l.id=lesson and l.meet_url is not null
  left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=e.learner_id
  where public.is_course_staff() and (a.learner_id is not null or (l.published and exists (
    select from public.course_enrolments g join public.profiles p on p.id=g.learner_id
    where g.course_id=course and g.learner_id=e.learner_id and g.revoked_at is null
      and (g.expires_at is null or g.expires_at>coalesce(l.session_starts_at,now())) and p.deactivated_at is null
      and (not l.is_special or exists (select from public.special_lesson_access s
        where s.lesson_id=lesson and s.learner_id=e.learner_id and s.course_granted_at=g.granted_at
          and s.starts_at<=coalesce(l.session_starts_at,now()) and s.expires_at>coalesce(l.session_starts_at,now())
          and (s.revoked_at is null or s.revoked_at>coalesce(l.session_starts_at,now()))))
  )));
$$;
