-- Correct only the unused course field. Existing orders, grants and access dates are unchanged.
alter table public.courses disable trigger user;
update public.courses set default_access_days = null where access_mode in ('date','batch_end');
alter table public.courses enable trigger user;

-- From 005: only the current release mode can delay a new-lesson notification.
create or replace function public.refresh_my_notifications() returns void
language plpgsql security definer set search_path = '' as $$
declare learner uuid:=auth.uid();
begin
  if learner is null or not public.is_active_account() or not exists (
    select from public.profiles where id=learner and role='learner' and deactivated_at is null)
  then raise exception 'Active learner required' using errcode='42501'; end if;

  -- Only this learner's live courses, then the current time windows. Skip known keys
  -- before the limit so a large backlog drains on subsequent visits. Epoch keys are
  -- independent of the Postgres connection's time zone. The unique index handles races.
  with active as materialized (
    select c.id,c.title,c.lesson_release,c.notify_class,c.reminder_minutes,c.notify_lesson,c.lesson_notices_since,
      c.notify_access,c.warning_days,e.granted_at,e.expires_at
    from public.course_enrolments e join public.courses c on c.id=e.course_id
    where e.learner_id=learner and e.revoked_at is null and (e.expires_at is null or e.expires_at>now())
      and c.status='published' and (c.notify_class or c.notify_lesson or c.notify_access)
      and public.has_course_access(c.id) and not public.course_read_only(c.id)
  ), due(kind,entity_id,message,dedupe_key,priority,due_at) as (
    select 'class',l.id,format('Live class "%s" starts at %s IST.',l.title,
      to_char(l.session_starts_at at time zone 'Asia/Kolkata','FMHH12:MI am')),
      'class:'||l.id||':'||extract(epoch from l.session_starts_at),1,l.session_starts_at
    from active c join public.lessons l on l.course_id=c.id
    where c.notify_class and l.published and l.archived_at is null
      and l.session_starts_at between now() and now()+make_interval(mins=>c.reminder_minutes)
      and public.has_lesson_access(c.id,l.id)
    union all
    select 'access',c.id,format('Your access to "%s" ends on %s IST.',c.title,
      to_char(c.expires_at at time zone 'Asia/Kolkata','FMDD Mon YYYY, FMHH12:MI am')),
      'access:'||c.id||':'||extract(epoch from c.expires_at),2,c.expires_at
    from active c where c.notify_access and c.expires_at<=now()+make_interval(days=>c.warning_days)
    union all
    select 'lesson',l.id,format('New lesson open in "%s": "%s".',c.title,l.title),
      'lesson:'||l.id,3,opened.at
    from active c join public.lessons l on l.course_id=c.id
    cross join lateral (select greatest(l.published_at,
      case when c.lesson_release='date' then l.release_at end,
      case when c.lesson_release='days' then c.granted_at+make_interval(days=>l.release_after_days) end) as at) opened
    where c.notify_lesson and l.published and l.archived_at is null
      and opened.at>c.granted_at and opened.at>=c.lesson_notices_since
      and opened.at between now()-interval '7 days' and now()
      and public.has_lesson_access(c.id,l.id)
  )
  insert into public.learner_notifications(learner_id,kind,entity_id,message,dedupe_key)
    select learner,d.kind,d.entity_id,d.message,d.dedupe_key from due d
    where not exists (select from public.learner_notifications n where n.learner_id=learner and n.dedupe_key=d.dedupe_key)
    order by priority,due_at,entity_id limit 100
    on conflict do nothing;
end;
$$;

-- From 005: record the displaced file in the successful copy's existing audit entry.
-- This gives the copier permission to clean up that file even if another staff member
-- uploaded it. Never grant deletion of an upload just because it is unreferenced.
create or replace function public.copy_course_settings(target uuid,source uuid,groups text[],signature_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  src public.courses; dest public.courses; saved public.courses;
  gaps text[];
  schedule boolean := 'schedule'=any(groups);
  certificate boolean := 'certificate'=any(groups);
  notifications boolean := 'notifications'=any(groups);
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if target=source or coalesce(cardinality(groups),0) not between 1 and 3
    or cardinality(groups)<>(select count(distinct g) from unnest(groups) g)
    or not groups <@ array['schedule','certificate','notifications'] then
    raise exception 'Choose another course and valid groups' using errcode='22023';
  end if;
  perform id from public.courses where id in (target,source) order by id for update;
  select * into src from public.courses where id=source and status<>'archived';
  select * into dest from public.courses where id=target;
  if src.id is null or dest.id is null then raise exception 'Course not found' using errcode='P0002'; end if;

  if certificate and src.certificate_signature_path is not null then
    if signature_path is null or split_part(signature_path,'/',1)<>target::text
      or right(signature_path,4)<>right(src.certificate_signature_path,4)
      or not exists (select from storage.objects o where o.bucket_id='certificate-media' and o.name=signature_path)
      or not public.unused_course_signature(signature_path) then
      raise exception 'A separate signature upload is required' using errcode='22023';
    end if;
  elsif signature_path is not null then
    raise exception 'Unexpected signature' using errcode='22023';
  end if;

  update public.courses c set
    language=case when schedule then src.language else c.language end,
    weekly_effort_hours=case when schedule then src.weekly_effort_hours else c.weekly_effort_hours end,
    duration_minutes=case when schedule then src.duration_minutes else c.duration_minutes end,
    lesson_order=case when schedule then src.lesson_order else c.lesson_order end,
    lesson_release=case when schedule then src.lesson_release else c.lesson_release end,
    join_window_minutes=case when schedule then src.join_window_minutes else c.join_window_minutes end,
    recording_access=case when schedule then src.recording_access else c.recording_access end,
    recording_days=case when schedule then src.recording_days else c.recording_days end,
    access_mode=case when schedule then src.access_mode else c.access_mode end,
    default_access_days=case when schedule then src.default_access_days else c.default_access_days end,
    access_until=case when schedule then src.access_until else c.access_until end,
    access_after_end_days=case when schedule then src.access_after_end_days else c.access_after_end_days end,
    after_expiry=case when schedule then src.after_expiry else c.after_expiry end,
    enrolment_kind=case when schedule then src.enrolment_kind else c.enrolment_kind end,
    certificate_enabled=case when certificate then src.certificate_enabled else c.certificate_enabled end,
    certificate_lessons=case when certificate then src.certificate_lessons else c.certificate_lessons end,
    certificate_attendance=case when certificate then src.certificate_attendance else c.certificate_attendance end,
    certificate_quiz=case when certificate then src.certificate_quiz else c.certificate_quiz end,
    certificate_min_score=case when certificate then src.certificate_min_score else c.certificate_min_score end,
    certificate_issue=case when certificate then src.certificate_issue else c.certificate_issue end,
    certificate_valid_months=case when certificate then src.certificate_valid_months else c.certificate_valid_months end,
    certificate_result_display=case when certificate then src.certificate_result_display else c.certificate_result_display end,
    certificate_grades=case when certificate then src.certificate_grades else c.certificate_grades end,
    certificate_show_hours=case when certificate then src.certificate_show_hours else c.certificate_show_hours end,
    certificate_signatory_name=case when certificate then src.certificate_signatory_name else c.certificate_signatory_name end,
    certificate_signatory_title=case when certificate then src.certificate_signatory_title else c.certificate_signatory_title end,
    certificate_signature_path=case when certificate then signature_path else c.certificate_signature_path end,
    certificate_note=case when certificate then src.certificate_note else c.certificate_note end,
    notify_class=case when notifications then src.notify_class else c.notify_class end,
    reminder_minutes=case when notifications then src.reminder_minutes else c.reminder_minutes end,
    notify_lesson=case when notifications then src.notify_lesson else c.notify_lesson end,
    notify_access=case when notifications then src.notify_access else c.notify_access end,
    warning_days=case when notifications then src.warning_days else c.warning_days end,
    notify_results=case when notifications then src.notify_results else c.notify_results end,
    notify_certificate=case when notifications then src.notify_certificate else c.notify_certificate end
  where c.id=target returning * into saved;
  -- The invoker guard is scoped to current_user='authenticated'. A definer RPC
  -- must enforce the same no-new-gaps rule under the lock, including legacy courses.
  if dest.status='published' then
    gaps:=array(select p from unnest(public.course_setup_problems(saved)) p
      where p<>all(public.course_setup_problems(dest)));
    if cardinality(gaps)>0 then
      raise exception 'Copy would leave gaps: %',array_to_string(gaps,', ') using errcode='22023';
    end if;
  end if;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),target,'course_settings','UPDATE',jsonb_build_object(
      'state','Settings copied from '||src.title,'source',source,'groups',groups) ||
      case when certificate and dest.certificate_signature_path is not null then
        jsonb_build_object('replaced_signature',dest.certificate_signature_path)
      else '{}'::jsonb end);
end;
$$;

create function public.replaced_course_signature(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_course_staff() and exists (
    select from public.staff_audit_log a
    where a.actor_id=auth.uid() and a.resource='course_settings' and a.operation='UPDATE'
      and a.subject_id::text=split_part(path,'/',1)
      and a.changes->>'replaced_signature'=path
  );
$$;
revoke all on function public.replaced_course_signature(text) from public,anon;
grant execute on function public.replaced_course_signature(text) to authenticated;

-- Recheck every course and issued certificate at deletion, including archived and revoked rows.
alter policy discard_unused_signature on storage.objects to authenticated
  using (bucket_id='certificate-media' and public.unused_course_signature(name)
    and (owner_id=auth.uid()::text or public.replaced_course_signature(name)));
