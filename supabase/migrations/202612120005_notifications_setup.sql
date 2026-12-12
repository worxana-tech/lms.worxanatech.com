-- Stage F. Existing rows retain their behaviour. Future courses start without rules.
alter table public.courses
  alter column default_access_days drop default, alter column default_access_days drop not null,
  alter column certificate_grades drop default, alter column certificate_grades drop not null,
  add constraint courses_access_days_required check (access_mode is distinct from 'days' or default_access_days is not null),
  add column notify_class boolean, add column reminder_minutes integer,
  add column notify_lesson boolean, add column lesson_notices_since timestamptz,
  add column notify_access boolean, add column warning_days integer,
  add column notify_results boolean, add column notify_certificate boolean,
  add constraint courses_reminder_window check (case when notify_class then
    reminder_minutes is not null and reminder_minutes between 5 and 1440 else reminder_minutes is null end),
  add constraint courses_access_warning check (case when notify_access then
    warning_days is not null and warning_days between 1 and 60 else warning_days is null end);

alter table public.courses disable trigger user;
update public.courses set notify_class=false, notify_lesson=false, notify_access=false,
  notify_results=true, notify_certificate=true;
alter table public.courses enable trigger user;
grant select (notify_class,reminder_minutes,notify_lesson,notify_access,warning_days,notify_results,notify_certificate),
  insert (notify_class,reminder_minutes,notify_lesson,notify_access,warning_days,notify_results,notify_certificate),
  update (notify_class,reminder_minutes,notify_lesson,notify_access,warning_days,notify_results,notify_certificate)
  on public.courses to authenticated;

alter table public.lessons add column published_at timestamptz;
-- This schema tracks creation in the INSERT revision/audit, not in lessons.created_at.
-- Older lessons without that evidence must not appear to have just been published.
alter table public.lessons disable trigger user;
with creation as (
  select lesson_id, min(recorded_at) as created_at from (
    select lesson_id,recorded_at from public.lesson_revisions where operation='INSERT'
    union all
    select subject_id,recorded_at from public.staff_audit_log where resource='lessons' and operation='INSERT'
  ) history group by lesson_id
)
update public.lessons l set published_at=coalesce(
  (select created_at from creation where lesson_id=l.id), '-infinity'::timestamptz) where l.published;
alter table public.lessons enable trigger user;

create function public.stamp_lesson_notices() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name='lessons' then
    if new.published and (tg_op='INSERT' or not old.published) then new.published_at:=now(); end if;
  elsif new.notify_lesson is true and (tg_op='INSERT' or old.notify_lesson is not true) then
    new.lesson_notices_since:=now();
  elsif new.notify_lesson is not true then new.lesson_notices_since:=null;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_lesson_notices() from public,anon,authenticated;
create trigger stamp_published before insert or update of published on public.lessons
  for each row execute function public.stamp_lesson_notices();
create trigger stamp_lesson_notices before insert or update of notify_lesson on public.courses
  for each row execute function public.stamp_lesson_notices();

-- Keep the order and the applicability of publishing checks in one place.
create function public.course_setup_items(c public.courses)
returns table(area text,label text,done boolean,applies boolean)
language sql stable set search_path = '' as $$
  select section,description,chosen is true,required is true from (values
    (1,'Schedule','Course language',c.language is not null,true),
    (2,'Schedule','Total hours',c.duration_minutes is not null,true),
    (3,'Schedule','Weekly effort',c.weekly_effort_hours is not null,true),
    (4,'Schedule','Lesson order',c.lesson_order is not null,true),
    (5,'Schedule','How lessons are released',c.lesson_release is not null,true),
    (6,'Schedule','When the Join button appears',c.join_window_minutes is not null,true),
    (7,'Schedule','How long recordings stay available',c.recording_access is not null,true),
    (8,'Schedule','How learners join',c.enrolment_kind is not null,true),
    (9,'Batches','At least one batch',exists (select from public.course_batches b
      where b.course_id=c.id and b.archived_at is null),c.enrolment_kind='batches'),
    (10,'Schedule','Access period',c.access_mode is not null,true),
    (11,'Schedule','Access end date has passed',false,c.access_mode='date' and c.access_until<=now()),
    (12,'Schedule','What learners keep after access ends',c.after_expiry is not null,true),
    (13,'Certificate','Whether the course awards a certificate',c.certificate_enabled is not null,true),
    (14,'Certificate','Lessons needed for the certificate',c.certificate_lessons is not null,c.certificate_enabled),
    (15,'Certificate','Live sessions needed for the certificate',c.certificate_attendance is not null,c.certificate_enabled),
    (16,'Certificate','Quizzes needed for the certificate',c.certificate_quiz is not null,c.certificate_enabled),
    (17,'Certificate','Minimum certificate score',c.certificate_min_score is not null,c.certificate_enabled and c.certificate_quiz<>'none'),
    (18,'Certificate','How certificates are issued',c.certificate_issue is not null,c.certificate_enabled),
    (19,'Certificate','When certificates expire',c.certificate_valid_months is not null,c.certificate_enabled),
    (20,'Certificate','Score or grade on the certificate',c.certificate_result_display is not null,c.certificate_enabled),
    (21,'Certificate','Grade bands',jsonb_array_length(c.certificate_grades)>0,c.certificate_enabled and c.certificate_result_display in ('grade','both')),
    (22,'Certificate','Course hours on the certificate',c.certificate_show_hours is not null,c.certificate_enabled),
    (23,'Notifications','Class reminder',c.notify_class is not null,true),
    (24,'Notifications','New lesson notice',c.notify_lesson is not null,true),
    (25,'Notifications','Access ending notice',c.notify_access is not null,true),
    (26,'Notifications','Results notice',c.notify_results is not null,true),
    (27,'Notifications','Certificate notice',c.notify_certificate is not null,true)
  ) items(ordinal,section,description,chosen,required) order by ordinal;
$$;
revoke all on function public.course_setup_items(public.courses) from public,anon,authenticated;

create or replace function public.course_setup_problems(c public.courses) returns text[]
language sql stable security definer set search_path = '' as $$
  select array(select label from public.course_setup_items(c) with ordinality
    where applies and not done order by ordinality);
$$;

create function public.course_setup_checklist(course uuid)
returns table(area text,label text,done boolean,applies boolean,quiz_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare c public.courses;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select * into c from public.courses where id=course;
  if not found then raise exception 'Course not found' using errcode='P0002'; end if;
  return query select i.area,i.label,i.done,i.applies,null::uuid from public.course_setup_items(c) with ordinality i
    where i.applies order by i.ordinality;
  return query select 'Quizzes'::text,q.title||case when q.published then ' · Finish setup' else ' · Unpublished' end,
    false,true,q.id from public.course_quizzes q where q.course_id=course and
    (not q.published or cardinality(public.quiz_setup_missing(q))>0 or cardinality(public.quiz_question_problems(q))>0)
    order by q.position,q.title,q.id;
end;
$$;
revoke all on function public.course_setup_checklist(uuid) from public,anon;
grant execute on function public.course_setup_checklist(uuid) to authenticated;

alter table public.learner_notifications
  add column dedupe_key text,
  drop constraint learner_notifications_kind_check,
  add constraint learner_notifications_kind_check check (kind in ('account','enrolment','payment','assessment','coupon',
    'certificate','certificate_request','batch','class','lesson','access'));
create unique index learner_notification_dedupe on public.learner_notifications(learner_id,dedupe_key)
  where dedupe_key is not null;
create index live_lesson_reminders on public.lessons(course_id,session_starts_at)
  where published and archived_at is null and session_starts_at is not null;
create index open_lesson_notices on public.lessons(course_id,published_at desc)
  where published and archived_at is null;
create index enrolment_notices on public.course_enrolments(learner_id,expires_at,course_id) where revoked_at is null;

create function public.refresh_my_notifications() returns void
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
    select c.id,c.title,c.notify_class,c.reminder_minutes,c.notify_lesson,c.lesson_notices_since,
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
    cross join lateral (select greatest(l.published_at,l.release_at,
      c.granted_at+make_interval(days=>l.release_after_days)) as at) opened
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
revoke all on function public.refresh_my_notifications() from public,anon;
grant execute on function public.refresh_my_notifications() to authenticated;

-- Preserve account, payment, enrolment, extra-attempt and submission receipts.
create or replace function public.notify_learner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare quiz_title text; visible boolean;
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
    select q.title, public.quiz_results_released(q.id) into quiz_title, visible from public.course_quizzes q where q.id=new.quiz_id;
    if new.status is distinct from 'pending_review' and visible and new.passed is not null
      and not exists (select from public.courses where id=new.course_id and notify_results) then return new; end if;
    insert into public.learner_notifications(learner_id,kind,entity_id,dedupe_key,message)
    values (new.learner_id,'assessment',new.course_id,'attempt:'||new.id,
      case when new.status='pending_review' then format('Your answers for "%s" were submitted and are waiting to be marked.', quiz_title)
        when not visible or new.passed is null then format('Your answers for "%s" were submitted.', quiz_title)
        when new.passed then 'Your quiz was scored and you passed.'
        else 'Your quiz was scored. Review the results before your next attempt.' end) on conflict do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.release_quiz_results(quiz uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.course_quizzes%rowtype;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select * into q from public.course_quizzes where id=quiz for update;
  if not found then raise exception 'Quiz not found' using errcode='P0002'; end if;
  if q.result_timing<>'release' then raise exception 'This quiz does not hold results for release' using errcode='22023'; end if;
  if q.results_release_at<=now() then return; end if;
  update public.course_quizzes set results_release_at=now() where id=quiz;
  if not exists (select from public.courses where id=q.course_id and notify_results) then return; end if;
  insert into public.learner_notifications(learner_id,kind,entity_id,dedupe_key,message)
    select distinct a.learner_id,'assessment',q.course_id,'release:'||quiz||':'||extract(epoch from now()),format('Results for "%s" are ready.', q.title)
    from public.quiz_attempts a where a.quiz_id=quiz on conflict do nothing;
end;
$$;

create or replace function public.grade_quiz_text_answer(attempt uuid, question uuid, earned numeric, feedback text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.timed_quiz_sittings%rowtype; q public.course_quizzes%rowtype; entry jsonb; total numeric; maximum numeric;
  still_pending boolean; did_pass boolean; right_count integer;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  select * into s from public.timed_quiz_sittings where id=attempt for update;
  entry := s.results->(question::text);
  if entry is null or entry->>'kind'<>'short_text' then raise exception 'That answer is not waiting for marking' using errcode='22023'; end if;
  if earned is null or earned<0 or earned>(entry->>'marks')::numeric then
    raise exception 'Give between 0 and % marks', entry->>'marks' using errcode='22023';
  end if;
  if feedback is not null and char_length(feedback)>2000 then raise exception 'Feedback can be up to 2000 characters' using errcode='22023'; end if;
  select * into q from public.course_quizzes where id=s.quiz_id;
  entry := entry || jsonb_build_object('earned',earned,'pending',false,'correct',earned=(entry->>'marks')::numeric,
    'feedback',nullif(btrim(coalesce(feedback,'')),''),'marked_by',auth.uid(),'marked_at',now());
  s.results := jsonb_set(s.results, array[question::text], entry);
  update public.timed_quiz_sittings set results=s.results where id=attempt;
  select sum(coalesce((value->>'earned')::numeric,0)), sum((value->>'marks')::numeric), bool_or(coalesce((value->>'pending')::boolean,false)),
    count(*) filter (where (value->>'correct')::boolean)
    into total, maximum, still_pending, right_count from jsonb_each(s.results);
  total := greatest(total,0);
  did_pass := case when q.kind<>'graded' or still_pending then null when q.pass_mode='marks' then total>=q.pass_marks
    else total*100>=coalesce(q.pass_percent,101)*maximum end;
  update public.quiz_attempts set score=total, percent=round(total*100/nullif(maximum,0),2), correct_count=right_count,
    passed=did_pass, status=case when still_pending then 'pending_review' else 'graded' end,
    graded_at=case when still_pending then null else now() end where id=attempt;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),attempt,'quiz_text_answer','UPDATE',jsonb_build_object('state','Text answer marked','question',question,'marks',earned));
  if not still_pending and exists (select from public.courses where id=q.course_id and notify_results) then
    insert into public.learner_notifications(learner_id,kind,entity_id,dedupe_key,message)
      select a.learner_id,'assessment',q.course_id,'marked:'||attempt,format('Your answers for "%s" have been marked.', q.title)
      from public.quiz_attempts a where a.id=attempt and public.quiz_results_released(q.id) on conflict do nothing;
  end if;
end;
$$;

create or replace function public.grant_course_certificate(course uuid, learner uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.courses%rowtype; progress jsonb := public.certificate_progress(course, learner); certification uuid;
begin
  select * into c from public.courses where id=course;
  insert into public.course_certificates(course_id,learner_id,learner_name,course_title,expires_at,score,grade,hours,
      signatory_name,signatory_title,signature_path,note)
    select c.id,learner,left(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),split_part(u.email,'@',1),'Learner'),120),c.title,
      case when coalesce(c.certificate_valid_months,0)>0 then now()+make_interval(months => c.certificate_valid_months) end,
      case when c.certificate_result_display in ('score','both') then (progress->>'score')::numeric end,
      case when c.certificate_result_display in ('grade','both') then progress->>'grade' end,
      case when c.certificate_show_hours and c.duration_minutes>0 then round(c.duration_minutes/60.0,1) end,
      c.certificate_signatory_name,c.certificate_signatory_title,c.certificate_signature_path,c.certificate_note
    from auth.users u where u.id=learner
    on conflict (learner_id,course_id) where revoked_at is null do nothing
    returning id into certification;
  if certification is null then
    select id into certification from public.course_certificates where course_id=course and learner_id=learner and revoked_at is null;
    return certification;
  end if;
  if c.notify_certificate then
    insert into public.learner_notifications(learner_id,kind,entity_id,dedupe_key,message)
      values (learner,'certificate',certification,'certificate:'||certification,
        format('Your certificate for "%s" is ready.', c.title)) on conflict do nothing;
  end if;
  return certification;
end;
$$;

create unique index course_signature_per_file on public.courses(certificate_signature_path)
  where certificate_signature_path is not null;

-- A staff member can only discard an unused upload of their own. Issued snapshots
-- and the current signatures of all courses (including archived ones) stay protected.
create function public.unused_course_signature(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_course_staff() and not exists (select from public.courses where certificate_signature_path=path)
    and not exists (select from public.course_certificates where signature_path=path);
$$;
revoke all on function public.unused_course_signature(text) from public,anon;
grant execute on function public.unused_course_signature(text) to authenticated;
create policy discard_unused_signature on storage.objects for delete to authenticated
  using (bucket_id='certificate-media' and owner_id=auth.uid()::text and public.unused_course_signature(name));

-- An explicit allowlist excludes commerce, identity, content, and operational timestamps.
create function public.copy_course_settings(target uuid,source uuid,groups text[],signature_path text) returns void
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
      'state','Settings copied from '||src.title,'source',source,'groups',groups));
end;
$$;

-- Compare the preview with both locked rows before applying the confirmed selection.
create function public.confirm_course_settings(target uuid,source uuid,groups text[],signature_path text,
  expected_source jsonb,expected_target jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  perform id from public.courses where id in (target,source) order by id for update;
  if not exists (select from public.courses c where id=source and to_jsonb(c) @> expected_source)
    or not exists (select from public.courses c where id=target and to_jsonb(c) @> expected_target) then
    raise exception 'Review the changed settings again' using errcode='40001';
  end if;
  perform public.copy_course_settings(target,source,groups,signature_path);
end;
$$;
revoke all on function public.copy_course_settings(uuid,uuid,text[],text),
  public.confirm_course_settings(uuid,uuid,text[],text,jsonb,jsonb) from public,anon;
grant execute on function public.copy_course_settings(uuid,uuid,text[],text),
  public.confirm_course_settings(uuid,uuid,text[],text,jsonb,jsonb) to authenticated;
