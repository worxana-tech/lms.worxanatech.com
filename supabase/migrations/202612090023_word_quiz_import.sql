create or replace function public.lock_draft_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
declare live boolean; target uuid;
begin
  target := case when tg_op='DELETE' then old.course_id else new.course_id end;
  select published into live from public.course_quizzes where course_id=target for update;
  if live then raise exception 'Unpublish the quiz before editing its questions' using errcode='22023'; end if;
  if tg_op='DELETE' then return old; end if;
  if tg_op='UPDATE' and old.course_id is distinct from new.course_id then
    raise exception 'A question cannot move to another quiz' using errcode='22023';
  end if;
  if tg_op='INSERT' and (select count(*) from public.quiz_questions where course_id=target)>=100 then
    raise exception 'A quiz can have at most 100 questions' using errcode='22023';
  end if;
  if exists (select from unnest(new.choices) choice where choice is null or char_length(btrim(choice)) not between 1 and 300)
    or (select count(distinct lower(btrim(choice))) from unnest(new.choices) choice)<>cardinality(new.choices)
    or exists (select from unnest(new.correct_choices) answer where answer is null or answer not between 1 and cardinality(new.choices))
    or (select count(distinct answer) from unnest(new.correct_choices) answer)<>cardinality(new.correct_choices) then
    raise exception 'Choices must be distinct and every answer must match a choice' using errcode='22023';
  end if;
  return new;
end;
$$;

create table public.quiz_word_imports (
  request_id uuid primary key,
  course_id uuid not null references public.course_quizzes(course_id),
  actor_id uuid not null references public.profiles(id),
  imported_count integer not null
);
alter table public.quiz_word_imports enable row level security;
revoke all on public.quiz_word_imports from public, anon, authenticated;

create function public.import_quiz_questions(course uuid, request_id uuid, filename text, import_mode text, questions jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare live boolean; existing_count integer; max_position integer; qty integer; prior public.quiz_word_imports%rowtype; item record;
begin
  if not public.is_course_staff() then raise exception 'Course staff access required' using errcode='42501'; end if;
  if request_id is null or filename is null or char_length(filename) not between 6 and 200 or filename !~* '\.docx$'
    or import_mode is null or import_mode not in ('append','replace') or jsonb_typeof(questions) is distinct from 'array'
    or length(questions::text)>300000 then raise exception 'Invalid Word quiz import' using errcode='22023'; end if;
  qty := jsonb_array_length(questions);
  if qty not between 1 and 100 then raise exception 'Import between 1 and 100 questions' using errcode='22023'; end if;
  select published into live from public.course_quizzes where course_id=course for update;
  if not found then raise exception 'Save a draft quiz before importing' using errcode='P0002'; end if;
  select * into prior from public.quiz_word_imports r where r.request_id=import_quiz_questions.request_id;
  if found then
    if prior.actor_id=auth.uid() and prior.course_id=course then return prior.imported_count; end if;
    raise exception 'Import request already exists' using errcode='22023';
  end if;
  if live then raise exception 'Unpublish the quiz before importing questions' using errcode='22023'; end if;

  if import_mode='append' then
    select count(*),coalesce(max(position),0) into existing_count,max_position from public.quiz_questions where course_id=course;
    if existing_count+qty>100 then raise exception 'The import would exceed 100 questions' using errcode='22023'; end if;
    if max_position+qty>100 then
      with ranked as (select q.id,row_number() over (order by q.position,q.id)::integer as new_position
        from public.quiz_questions q where q.course_id=course)
      update public.quiz_questions q set position=r.new_position from ranked r where q.id=r.id and q.position<>r.new_position;
      max_position := existing_count;
    end if;
  else
    delete from public.quiz_questions where course_id=course;
    max_position := 0;
  end if;

  for item in select data,ordinality from jsonb_array_elements(questions) with ordinality as entries(data,ordinality) loop
    begin
      insert into public.quiz_questions(course_id,prompt,choices,correct_choices,position)
      values (course,item.data->>'prompt',
        array(select option from jsonb_array_elements_text(item.data->'choices') option),
        array(select answer::integer from jsonb_array_elements_text(item.data->'correct_choices') answer),
        max_position+item.ordinality);
    exception when data_exception or integrity_constraint_violation then
      raise exception 'Question %: check the text, choices and answers', item.ordinality using errcode='22023';
    end;
  end loop;
  insert into public.quiz_word_imports values (request_id,course,auth.uid(),qty);
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),course,'quiz_word_import','INSERT',
      jsonb_build_object('state','Word questions imported','filename',filename,'questions',qty,'mode',import_mode));
  return qty;
end;
$$;
revoke all on function public.import_quiz_questions(uuid,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.import_quiz_questions(uuid,uuid,text,text,jsonb) to authenticated;
