-- Temporary Word sources are private and scoped to the staff member who started the import.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('quiz-imports','quiz-imports',false,20971520,
  array['application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
create policy quiz_import_create on storage.objects for insert to authenticated
  with check (bucket_id='quiz-imports' and (select public.is_course_staff())
    and name ~ '^[0-9a-f-]{36}\.docx$');
create policy quiz_import_read on storage.objects for select to authenticated
  using (bucket_id='quiz-imports' and (select public.is_course_staff())
    and owner_id=(select auth.uid())::text and created_at > now()-interval '24 hours');
create policy quiz_import_remove on storage.objects for delete to authenticated
  using (bucket_id='quiz-imports' and (select public.is_course_staff()) and owner_id=(select auth.uid())::text);

-- The scheduled job uses the publishable key. Only a Storage multi-delete may
-- see expired objects. No anon download, list, signed URL, insert or update.
create policy quiz_import_expired_lookup on storage.objects for select to anon
  using (bucket_id='quiz-imports' and created_at <= now()-interval '24 hours'
    and (select storage.allow_only_operation('object.delete_many')));
create policy quiz_import_expired_purge on storage.objects for delete to anon
  using (bucket_id='quiz-imports' and created_at <= now()-interval '24 hours'
    and (select storage.allow_only_operation('object.delete_many')));

-- Return only opaque, expired handles. Never original filenames, course or actor identifiers.
create function public.expired_quiz_sources() returns setof text
language sql stable security definer set search_path='' as $$
  select name from storage.objects where bucket_id='quiz-imports' and name ~ '^[0-9a-f-]{36}\.docx$'
    and created_at<=now()-interval '24 hours' order by created_at limit 500
$$;
revoke all on function public.expired_quiz_sources() from public,authenticated;
grant execute on function public.expired_quiz_sources() to anon;

-- The legacy importer handles Word only. Its existing rows and writes remain compatible.
alter table public.quiz_word_imports add column file_type text not null default 'docx'
  check (file_type in ('pdf','docx'));

create function public.append_quiz_import(quiz uuid, request_id uuid, filename text, questions jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
  course uuid; live boolean; existing_count int; qty int; prior public.quiz_word_imports%rowtype;
  item record; media text; ext text; correct integer[]; points numeric;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if request_id is null or filename is null or char_length(filename) not between 5 and 200 or filename !~* '\.(docx|pdf)$'
    or jsonb_typeof(questions) is distinct from 'array' or length(questions::text)>400000
  then raise exception 'Invalid quiz import' using errcode='22023'; end if;
  qty := jsonb_array_length(questions);
  if qty not between 1 and 100 then raise exception 'Import between 1 and 100 questions' using errcode='22023'; end if;
  select q.published,q.course_id into live,course from public.course_quizzes q where q.id=quiz for update;
  if not found then raise exception 'Open a draft quiz to import' using errcode='P0002'; end if;
  select * into prior from public.quiz_word_imports r where r.request_id=append_quiz_import.request_id;
  if found then
    if prior.actor_id=auth.uid() and prior.quiz_id=quiz then return prior.imported_count; end if;
    raise exception 'Import request already exists' using errcode='22023';
  end if;
  if live then raise exception 'Unpublish the quiz before importing questions' using errcode='22023'; end if;
  select count(*) into existing_count from public.quiz_questions q where q.quiz_id=quiz;
  if existing_count+qty>100 then raise exception 'The import would exceed 100 questions' using errcode='22023'; end if;
  with ranked as (select q.id,row_number() over (order by q.position,q.id)::integer as pos
    from public.quiz_questions q where q.quiz_id=quiz)
  update public.quiz_questions q set position=r.pos from ranked r where q.id=r.id and q.position<>r.pos;
  ext := lower(substring(filename from '\.([^.]+)$'));
  for item in select data,ordinality from jsonb_array_elements(questions) with ordinality as entries(data,ordinality) loop
    media := item.data->>'image_path';
    points := (item.data->>'marks')::numeric;
    correct := array(select answer::int from jsonb_array_elements_text(item.data->'correct_choices') answer);
    if cardinality(correct)=0 or points is null or points not between 0.01 and 1000 or points<>round(points,2)
      or (media is not null and (media !~ ('^'||course||'/'||quiz||'/'||auth.uid()||'/'||request_id||'/[1-9][0-9]{0,2}\.(webp|png)$')
         or not exists(select from storage.objects where bucket_id='quiz-media' and name=media)))
    then raise exception 'Check question %',item.ordinality using errcode='22023'; end if;
    insert into public.quiz_questions(quiz_id,course_id,prompt,choices,correct_choices,position,marks,image_path)
    values (quiz,course,item.data->>'prompt',array(select option from jsonb_array_elements_text(item.data->'choices') option),
      correct,existing_count+item.ordinality,points,media);
  end loop;
  insert into public.quiz_word_imports(request_id,course_id,quiz_id,actor_id,imported_count,file_type)
    values (request_id,course,quiz,auth.uid(),qty,ext);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values(auth.uid(),course,'quiz_word_import','INSERT',jsonb_build_object('state','Questions imported',
      'filename',filename,'file_type',ext,'questions',qty,'mode','append','quiz',quiz));
  return qty;
end;
$$;

create function public.order_quiz_questions(quiz uuid, ids uuid[]) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  perform 1 from public.course_quizzes where id=quiz and not published for update;
  if not found or ids is null or cardinality(ids)>100
    or (select count(*) from public.quiz_questions where quiz_id=quiz)<>cardinality(ids)
    or (select count(*) from public.quiz_questions where quiz_id=quiz and id=any(ids))<>cardinality(ids)
  then raise exception 'Reload the draft to check its questions' using errcode='22023'; end if;
  update public.quiz_questions q set position=ordered.pos
    from unnest(ids) with ordinality ordered(id,pos)
    where q.quiz_id=quiz and q.id=ordered.id and q.position<>ordered.pos;
end;
$$;

create function public.remove_quiz_question(quiz uuid, question uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare keep boolean;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  perform 1 from public.course_quizzes where id=quiz and not published for update;
  if not found then raise exception 'Open a draft quiz' using errcode='22023'; end if;
  select exists(select from public.timed_quiz_sittings where quiz_id=quiz and question=any(question_ids)) into keep;
  if keep then update public.quiz_questions set active=false where quiz_id=quiz and id=question;
  else delete from public.quiz_questions where quiz_id=quiz and id=question; end if;
  if not found then raise exception 'Question not found' using errcode='P0002'; end if;
  with ranked as (
    select id,row_number() over (order by (id=question),position,id)::integer as pos
      from public.quiz_questions where quiz_id=quiz
  )
  update public.quiz_questions q set position=r.pos from ranked r where q.id=r.id and q.position<>r.pos;
  return keep;
end;
$$;
revoke all on function public.append_quiz_import(uuid,uuid,text,jsonb),public.order_quiz_questions(uuid,uuid[]),
  public.remove_quiz_question(uuid,uuid) from public,anon;
grant execute on function public.append_quiz_import(uuid,uuid,text,jsonb),public.order_quiz_questions(uuid,uuid[]),
  public.remove_quiz_question(uuid,uuid) to authenticated;

-- The old storage subquery ran as the learner and could not see staff-only question rows.
-- Authorize only the images actually drawn and visible in this learner's open sitting.
create function public.can_read_quiz_picture(path text) returns boolean
language sql stable security definer set search_path='' as $$
  select public.is_active_account() and exists(
    select from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
      join public.quiz_questions qq on qq.quiz_id=q.id and qq.id=any(s.question_ids)
     where s.learner_id=auth.uid() and s.submitted_at is null and q.published and qq.active
       and (s.expires_at is null or s.expires_at>now()) and qq.image_path=path
       and (q.navigation<>'forward' or array_position(s.question_ids,qq.id)<=s.current_index+1)
       and public.has_course_access(q.course_id)
  )
$$;
alter policy quiz_media_access on storage.objects
  using (bucket_id='quiz-media' and ((select public.is_course_staff()) or public.can_read_quiz_picture(name)));

create function public.quiz_attempt_banner(sitting uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('points',sum(qq.marks),'category',c.category,'minutes',q.time_limit_minutes)
    from public.timed_quiz_sittings s join public.course_quizzes q on q.id=s.quiz_id
      join public.courses c on c.id=q.course_id
      join public.quiz_questions qq on qq.quiz_id=q.id and qq.id=any(s.question_ids)
    where s.id=sitting and s.learner_id=auth.uid() and s.submitted_at is null and q.published
      and public.has_course_access(q.course_id) and public.is_active_account()
    group by c.category,q.time_limit_minutes
$$;
revoke all on function public.quiz_attempt_banner(uuid),public.can_read_quiz_picture(text) from public,anon;
grant execute on function public.quiz_attempt_banner(uuid),public.can_read_quiz_picture(text) to authenticated;
