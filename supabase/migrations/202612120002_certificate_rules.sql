-- Certificates: every rule is chosen per course by an Admin or Super Admin.
-- Nothing is preset for new courses; a course cannot be published until its certificate rules are chosen.
-- Existing courses keep their current behaviour (backfilled below).

-- 1. Course settings. NULL means "not chosen yet".
alter table public.courses
  alter column certificate_lessons drop not null, alter column certificate_lessons drop default,
  alter column certificate_quiz drop not null, alter column certificate_quiz drop default,
  alter column certificate_attendance drop not null, alter column certificate_attendance drop default,
  drop constraint courses_certificate_quiz_check,
  add constraint courses_certificate_quiz_check check (certificate_quiz in ('none','if_configured','required','all')),
  add column certificate_enabled boolean,
  add column certificate_min_score numeric(5,2) check (certificate_min_score between 0 and 100),
  add column certificate_issue text check (certificate_issue in ('auto','claim','approve')),
  add column certificate_valid_months integer check (certificate_valid_months between 0 and 120),
  add column certificate_result_display text check (certificate_result_display in ('none','score','grade','both')),
  add column certificate_grades jsonb not null default '[]'::jsonb
    check (jsonb_typeof(certificate_grades)='array' and jsonb_array_length(certificate_grades)<=8),
  add column certificate_show_hours boolean,
  add column certificate_signatory_name text check (char_length(certificate_signatory_name) between 1 and 80),
  add column certificate_signatory_title text check (char_length(certificate_signatory_title) between 1 and 80),
  add column certificate_signature_path text
    check (certificate_signature_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$'),
  add column certificate_note text check (char_length(certificate_note) between 1 and 160);

alter table public.courses disable trigger user;
update public.courses set certificate_enabled=true, certificate_min_score=0, certificate_issue='claim',
  certificate_valid_months=0, certificate_result_display='none',
  certificate_show_hours=coalesce(duration_minutes,0)>0;
alter table public.courses enable trigger user;

grant insert (certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,
    certificate_grades,certificate_show_hours,certificate_signatory_name,certificate_signatory_title,certificate_signature_path,certificate_note),
  update (certificate_enabled,certificate_min_score,certificate_issue,certificate_valid_months,certificate_result_display,
    certificate_grades,certificate_show_hours,certificate_signatory_name,certificate_signatory_title,certificate_signature_path,certificate_note)
  on public.courses to authenticated;

-- Grade bands: [{"label":"Distinction","min":85}, ...], each with a name and a different minimum score.
create function public.check_certificate_grades() returns trigger
language plpgsql set search_path = '' as $$
declare band jsonb; seen numeric[] := '{}'; low numeric;
begin
  for band in select value from jsonb_array_elements(new.certificate_grades) loop
    if jsonb_typeof(band)<>'object' or jsonb_typeof(band->'min') is distinct from 'number'
      or char_length(btrim(coalesce(band->>'label','')))not between 1 and 40 then
      raise exception 'Each grade needs a name and a minimum score' using errcode='22023';
    end if;
    low := (band->>'min')::numeric;
    if low<0 or low>100 or low=any(seen) then
      raise exception 'Each grade needs a different minimum score from 0 to 100' using errcode='22023';
    end if;
    seen := seen || low;
  end loop;
  return new;
end;
$$;
create trigger check_certificate_grades before insert or update of certificate_grades on public.courses
  for each row execute function public.check_certificate_grades();

-- 2. What still has to be chosen before a course can be published.
create function public.course_setup_problems(c public.courses) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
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
    case when c.certificate_enabled and c.certificate_show_hours is null then 'Course hours on the certificate' end,
    case when c.certificate_enabled and c.certificate_show_hours and coalesce(c.duration_minutes,0)=0
      then 'Course duration (shown as hours on the certificate)' end
  ], null);
$$;

create function public.guard_course_publish() returns trigger
language plpgsql set search_path = '' as $$
declare problems text[];
begin
  if new.status='published' and current_user='authenticated' then
    problems := public.course_setup_problems(new);
    if cardinality(problems)>0 then
      raise exception 'Finish the course setup before publishing: %', array_to_string(problems, ', ') using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_course_publish before insert or update on public.courses
  for each row execute function public.guard_course_publish();

create function public.course_setup_issues(course uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select public.course_setup_problems(c) from public.courses c where c.id=course and public.is_course_staff();
$$;

-- 3. Snapshot of what is printed on each certificate, so later edits never change an issued one.
alter table public.course_certificates
  add column expires_at timestamptz,
  add column score numeric(6,2),
  add column grade text,
  add column hours numeric(6,1),
  add column signatory_name text,
  add column signatory_title text,
  add column signature_path text,
  add column note text;

-- Certificates issued before this change printed the course duration; keep printing it.
update public.course_certificates c set hours=round(co.duration_minutes/60.0,1)
  from public.courses co where co.id=c.course_id and co.duration_minutes>0;

alter table public.learner_notifications drop constraint learner_notifications_kind_check,
  add constraint learner_notifications_kind_check
    check (kind in ('account','enrolment','payment','assessment','coupon','certificate','certificate_request'));

-- 4. Where a learner stands against the course's certificate rules.
-- Quiz results count only once they are released to the learner.
create function public.certificate_progress(course uuid, learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.courses%rowtype;
  total_lessons bigint; done_lessons bigint; total_sessions bigint; attended bigint;
  q record; counted public.quiz_attempts%rowtype; released boolean; passed boolean; pct numeric;
  quizzes jsonb := '[]'; required_count integer := 0; quizzes_met boolean := true; score_met boolean := true;
  required_scores numeric[] := '{}'; other_scores numeric[] := '{}'; score numeric; grade text;
  lessons_met boolean; attendance_met boolean; ready boolean; minimum numeric;
begin
  select * into c from public.courses where id=course;
  if not found then return null; end if;
  select count(*),count(p.completed_at) filter (where l.session_starts_at is null or p.completed_at>=l.session_starts_at),
    count(l.meet_url),count(a.lesson_id) filter (where l.meet_url is not null and a.present
      and (l.session_starts_at is null or a.marked_at>=l.session_starts_at)) into total_lessons,done_lessons,total_sessions,attended
    from public.lessons l left join public.lesson_progress p on p.lesson_id=l.id and p.learner_id=learner
    left join public.course_attendance a on a.lesson_id=l.id and a.learner_id=learner
    where l.course_id=course and l.published and not l.is_special;
  lessons_met := coalesce(c.certificate_lessons,0)=0 or (total_lessons>0 and done_lessons*100>=c.certificate_lessons*total_lessons);
  attendance_met := coalesce(c.certificate_attendance,0)=0
    or (total_sessions>0 and attended*100>=c.certificate_attendance*total_sessions);
  minimum := case when c.certificate_quiz is distinct from 'none' then coalesce(c.certificate_min_score,0) else 0 end;

  if c.certificate_quiz='required' and not exists (
    select 1 from public.course_quizzes where course_id=course and is_final and first_published_at is not null) then
    quizzes_met := false;
  end if;
  for q in select cq.id, cq.title, cq.is_final, cq.kind,
      case c.certificate_quiz when 'required' then cq.is_final when 'if_configured' then cq.is_final
        when 'all' then cq.kind='graded' else false end as required
    from public.course_quizzes cq where cq.course_id=course and cq.first_published_at is not null and cq.kind is distinct from 'survey'
    order by cq.is_final, cq.position nulls last, cq.title loop
    counted := public.quiz_counted_attempt(q.id, learner);
    released := public.quiz_results_released(q.id);
    passed := released and coalesce(counted.passed,false);
    pct := case when released then counted.percent end;
    if q.required then
      required_count := required_count+1;
      if not passed then quizzes_met := false; end if;
      if minimum>0 and coalesce(pct,-1)<minimum then score_met := false; end if;
      if pct is not null then required_scores := required_scores || pct; end if;
    elsif q.kind='graded' and pct is not null then
      other_scores := other_scores || pct;
    end if;
    if q.required or q.kind='graded' then
      quizzes := quizzes || jsonb_build_object('id',q.id,'title',q.title,'final',q.is_final,'required',q.required,
        'passed',passed,'percent',pct,'released',released,'attempted',counted.id is not null);
    end if;
  end loop;
  score := round(coalesce((select avg(v) from unnest(required_scores) v), (select avg(v) from unnest(other_scores) v)), 2);
  if score is not null then
    select band->>'label' into grade from jsonb_array_elements(c.certificate_grades) band
      where (band->>'min')::numeric<=score order by (band->>'min')::numeric desc limit 1;
  end if;
  ready := c.certificate_enabled is true and c.certificate_lessons is not null and c.certificate_attendance is not null
    and c.certificate_quiz is not null and c.certificate_issue is not null;
  return jsonb_build_object(
    'enabled', c.certificate_enabled is true, 'ready', ready, 'issue', c.certificate_issue,
    'lessons', jsonb_build_object('required', c.certificate_lessons, 'done', done_lessons, 'total', total_lessons, 'met', lessons_met),
    'attendance', jsonb_build_object('required', c.certificate_attendance, 'attended', attended, 'total', total_sessions, 'met', attendance_met),
    'quiz_rule', c.certificate_quiz, 'min_score', minimum, 'quizzes', quizzes, 'quizzes_met', quizzes_met, 'score_met', score_met,
    'score', score, 'grade', grade, 'valid_months', c.certificate_valid_months,
    'eligible', ready and lessons_met and attendance_met and quizzes_met and score_met);
end;
$$;

-- 5. Issuing. grant_course_certificate is internal; callers check access, enrolment and eligibility first.
create function public.grant_course_certificate(course uuid, learner uuid) returns uuid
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
  insert into public.learner_notifications(learner_id,kind,entity_id,message)
    values (learner,'certificate',certification,format('Your certificate for "%s" is ready.', c.title));
  return certification;
end;
$$;

create function public.active_course_learner(course uuid, learner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.courses c join public.course_enrolments e on e.course_id=c.id
    join public.profiles p on p.id=e.learner_id
    where c.id=course and c.status='published' and e.learner_id=learner and e.revoked_at is null
      and (e.expires_at is null or e.expires_at>now()) and p.deactivated_at is null);
$$;

create or replace function public.issue_course_certificate(course uuid, learner uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare target uuid := coalesce(learner,auth.uid()); certification uuid; progress jsonb;
begin
  if not public.is_active_account() or (learner is not null and not public.is_super_admin()) then
    raise exception 'Certificate access required' using errcode='42501';
  end if;
  perform public.lock_course_account(course,target);
  select id into certification from public.course_certificates where course_id=course and learner_id=target and revoked_at is null;
  if found then return certification; end if;
  perform 1 from public.courses c join public.course_enrolments e on e.course_id=c.id join public.profiles p on p.id=e.learner_id
    where c.id=course and c.status='published' and e.learner_id=target and e.revoked_at is null and (e.expires_at is null or e.expires_at>now())
      and p.deactivated_at is null for share of c,e,p;
  if not found then raise exception 'An active course enrolment is required' using errcode='22023'; end if;
  progress := public.certificate_progress(course,target);
  if not (progress->>'enabled')::boolean then
    raise exception 'This course does not award a certificate' using errcode='22023';
  end if;
  if learner is null and progress->>'issue'='approve' then
    raise exception 'This certificate is approved by staff. Request it instead.' using errcode='22023';
  end if;
  if not (progress->>'eligible')::boolean then
    raise exception 'Certificate requirements are incomplete' using errcode='22023';
  end if;
  return public.grant_course_certificate(course,target);
end;
$$;

-- Automatic issue: runs after the learner's own progress changes and never blocks that change.
create function public.try_auto_certificate(course uuid, learner uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.course_certificates where course_id=course and learner_id=learner and revoked_at is null)
    or not exists (select 1 from public.courses where id=course and certificate_enabled and certificate_issue='auto')
    or not public.active_course_learner(course, learner) then
    return;
  end if;
  if (public.certificate_progress(course, learner)->>'eligible')::boolean then
    perform public.grant_course_certificate(course, learner);
  end if;
exception when others then
  -- The learner's lesson, attendance or quiz change must still succeed; the certificate is issued on their next visit.
  return;
end;
$$;

create function public.auto_certificate_after_progress() returns trigger
language plpgsql security definer set search_path = '' as $$
declare learner record;
begin
  if tg_table_name='lesson_progress' then
    if new.completed_at is not null then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='course_attendance' then
    if new.present then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='quiz_attempts' then
    if new.status='graded' then perform public.try_auto_certificate(new.course_id, new.learner_id); end if;
  elsif tg_table_name='course_quizzes' then
    if new.results_release_at is not null and new.results_release_at<=now()
      and old.results_release_at is distinct from new.results_release_at then
      for learner in select distinct a.learner_id from public.quiz_attempts a where a.quiz_id=new.id and a.status='graded' loop
        perform public.try_auto_certificate(new.course_id, learner.learner_id);
      end loop;
    end if;
  end if;
  return null;
end;
$$;
create trigger auto_certificate after insert or update of completed_at on public.lesson_progress
  for each row execute function public.auto_certificate_after_progress();
create trigger auto_certificate after insert or update of present on public.course_attendance
  for each row execute function public.auto_certificate_after_progress();
create trigger auto_certificate after insert or update of status, passed, percent on public.quiz_attempts
  for each row execute function public.auto_certificate_after_progress();
create trigger auto_certificate after update of results_release_at on public.course_quizzes
  for each row execute function public.auto_certificate_after_progress();

-- 6. Staff approval.
create table public.certificate_requests (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  learner_id uuid not null references public.profiles(id),
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id),
  note text check (char_length(note) between 1 and 500),
  certificate_id uuid references public.course_certificates(id),
  check ((status='pending') = (decided_at is null))
);
create unique index one_pending_certificate_request on public.certificate_requests(course_id,learner_id) where status='pending';
create index certificate_request_queue on public.certificate_requests(status,requested_at);
alter table public.certificate_requests enable row level security;
revoke all on public.certificate_requests from public, anon, authenticated;
grant select on public.certificate_requests to authenticated;
create policy own_certificate_requests on public.certificate_requests for select to authenticated
  using (learner_id=(select auth.uid()) and (select public.is_active_account()));
create policy staff_certificate_requests on public.certificate_requests for select to authenticated
  using ((select public.is_course_staff()));

create function public.request_course_certificate(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare target uuid := auth.uid(); progress jsonb; request uuid;
begin
  if not public.is_active_account() then raise exception 'Certificate access required' using errcode='42501'; end if;
  perform public.lock_course_account(course,target);
  if exists (select 1 from public.course_certificates where course_id=course and learner_id=target and revoked_at is null) then
    raise exception 'You already have this certificate' using errcode='22023';
  end if;
  if not public.active_course_learner(course,target) then
    raise exception 'An active course enrolment is required' using errcode='22023';
  end if;
  progress := public.certificate_progress(course,target);
  if not (progress->>'enabled')::boolean or progress->>'issue' is distinct from 'approve' then
    raise exception 'This certificate is not approved by staff' using errcode='22023';
  end if;
  if not (progress->>'eligible')::boolean then
    raise exception 'Certificate requirements are incomplete' using errcode='22023';
  end if;
  select id into request from public.certificate_requests where course_id=course and learner_id=target and status='pending';
  if found then return request; end if;
  insert into public.certificate_requests(course_id,learner_id) values (course,target) returning id into request;
  return request;
end;
$$;

create function public.decide_certificate_request(request uuid, approve boolean, note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.certificate_requests%rowtype; certification uuid; title text; reason text := nullif(btrim(note),'');
begin
  if not public.is_active_account() or not public.is_course_staff() then
    raise exception 'Staff access required' using errcode='42501';
  end if;
  if char_length(reason)>500 then raise exception 'Keep the note under 500 characters' using errcode='22023'; end if;
  select * into r from public.certificate_requests where id=request for update;
  if not found or r.status<>'pending' then raise exception 'This request was already decided' using errcode='22023'; end if;
  select c.title into title from public.courses c where c.id=r.course_id;
  if approve then
    perform public.lock_course_account(r.course_id,r.learner_id);
    if not public.active_course_learner(r.course_id,r.learner_id)
      or not (public.certificate_progress(r.course_id,r.learner_id)->>'eligible')::boolean then
      raise exception 'The learner no longer meets the certificate requirements' using errcode='22023';
    end if;
    certification := public.grant_course_certificate(r.course_id,r.learner_id);
  else
    insert into public.learner_notifications(learner_id,kind,entity_id,message) values (r.learner_id,'certificate_request',r.course_id,
      format('Your certificate request for "%s" was not approved.', title) || coalesce(' ' || reason, ''));
  end if;
  update public.certificate_requests set status=case when approve then 'approved' else 'rejected' end,
    decided_at=now(), decided_by=auth.uid(), note=reason, certificate_id=certification where id=request;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),r.learner_id,'certificate_request','UPDATE',
      jsonb_build_object('course',r.course_id,'request',r.id,'decision',case when approve then 'Approved' else 'Rejected' end,'note',reason));
  return certification;
end;
$$;

-- 7. The learner's view of their certificate on a course page.
create function public.learner_certificate_status(course uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  learner uuid := auth.uid();
  certification uuid; issued timestamptz; expires timestamptz;
  request_status text; request_note text; requested timestamptz; decided timestamptz;
begin
  if not public.is_active_account() then raise exception 'Certificate access required' using errcode='42501'; end if;
  select id,issued_at,expires_at into certification,issued,expires from public.course_certificates
    where course_id=course and learner_id=learner and revoked_at is null;
  if certification is null and not public.active_course_learner(course, learner) then return null; end if;
  select status,note,requested_at,decided_at into request_status,request_note,requested,decided from public.certificate_requests
    where course_id=course and learner_id=learner order by requested_at desc limit 1;
  return public.certificate_progress(course, learner) || jsonb_build_object(
    'certificate', case when certification is not null
      then jsonb_build_object('id',certification,'issued_at',issued,'expires_at',expires) end,
    'request', case when request_status is not null then jsonb_build_object('status',request_status,'note',request_note,
      'requested_at',requested,'decided_at',decided) end);
end;
$$;

-- Staff see the same progress when deciding a request.
create function public.staff_certificate_progress(course uuid, learner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.is_course_staff() then public.certificate_progress(course, learner) end;
$$;

-- 8. Public verification shows the expiry date too.
drop function public.match_course_certificate(uuid,text);
create function public.match_course_certificate(certificate uuid, holder_name text)
returns table(learner_name text, course_title text, issued_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.learner_name,c.course_title,c.issued_at,c.expires_at from public.course_certificates c where c.id=certificate and c.revoked_at is null
    and char_length(btrim(holder_name)) between 1 and 120
    and regexp_replace(lower(btrim(c.learner_name)),'[[:space:]]+',' ','g')=regexp_replace(lower(btrim(holder_name)),'[[:space:]]+',' ','g');
$$;

-- 9. Signature images live in a private bucket; holders read only the one printed on their certificate.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('certificate-media','certificate-media',false,1048576,array['image/png','image/jpeg']);
create policy staff_add_certificate_media on storage.objects for insert to authenticated
  with check (bucket_id='certificate-media' and (select public.is_course_staff()));
create policy staff_update_certificate_media on storage.objects for update to authenticated
  using (bucket_id='certificate-media' and (select public.is_course_staff()))
  with check (bucket_id='certificate-media' and (select public.is_course_staff()));
create policy certificate_media_access on storage.objects for select to authenticated
  using (bucket_id='certificate-media' and ((select public.is_course_staff()) or exists (
    select 1 from public.course_certificates c where c.signature_path=storage.objects.name
      and c.learner_id=(select auth.uid()) and c.revoked_at is null)));

-- 10. Function access.
revoke all on function public.check_certificate_grades(), public.course_setup_problems(public.courses), public.guard_course_publish(),
  public.course_setup_issues(uuid), public.certificate_progress(uuid,uuid), public.grant_course_certificate(uuid,uuid),
  public.active_course_learner(uuid,uuid), public.try_auto_certificate(uuid,uuid), public.auto_certificate_after_progress(),
  public.request_course_certificate(uuid), public.decide_certificate_request(uuid,boolean,text),
  public.learner_certificate_status(uuid), public.staff_certificate_progress(uuid,uuid),
  public.match_course_certificate(uuid,text) from public, anon, authenticated;
grant execute on function public.course_setup_problems(public.courses), public.course_setup_issues(uuid),
  public.request_course_certificate(uuid), public.decide_certificate_request(uuid,boolean,text),
  public.learner_certificate_status(uuid), public.staff_certificate_progress(uuid,uuid) to authenticated;
grant execute on function public.match_course_certificate(uuid,text) to anon, authenticated;
