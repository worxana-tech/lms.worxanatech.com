create table public.learning_paths (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description)<=1200),
  course_ids uuid[] not null check (cardinality(course_ids) between 1 and 50),
  published boolean not null default false
);
alter table public.learning_paths enable row level security;
revoke all on public.learning_paths from public, anon, authenticated;
grant select,insert,update on public.learning_paths to authenticated;
create policy manage_learning_paths on public.learning_paths for all to authenticated
  using ((select public.is_course_staff())) with check ((select public.is_course_staff()));

create function public.check_learning_path_courses() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.courses c where c.id=any(new.course_ids))<>cardinality(new.course_ids) then
    raise exception 'Select existing courses once each' using errcode='22023';
  end if;
  if new.published and exists (select 1 from public.courses c where c.id=any(new.course_ids) and c.status<>'published') then
    raise exception 'Publish every course in the path first' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.check_learning_path_courses() from public, anon, authenticated;
create trigger check_learning_path_courses before insert or update on public.learning_paths
  for each row execute function public.check_learning_path_courses();
create trigger audit_learning_paths after insert or update on public.learning_paths for each row execute function public.capture_staff_change();

create function public.published_learning_paths()
returns table(id uuid,title text,description text,courses jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.title,p.description,
    jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) order by entry.ordinal)
  from public.learning_paths p cross join lateral unnest(p.course_ids) with ordinality entry(course_id,ordinal)
  join public.courses c on c.id=entry.course_id and c.status='published'
  where p.published group by p.id order by p.title,p.id;
$$;
revoke all on function public.published_learning_paths() from public, anon, authenticated;
grant execute on function public.published_learning_paths() to anon, authenticated;

alter table public.courses add column tax_basis_points integer not null default 0
  check (tax_basis_points between 0 and 10000 and (price_paise is not null or tax_basis_points=0));
alter table public.course_orders add column tax_paise integer not null default 0 check (tax_paise>=0 and tax_paise<amount_paise);

create function public.set_course_tax(course uuid, basis_points integer) returns void
language plpgsql security definer set search_path = '' as $$
declare previous integer;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if basis_points is null or basis_points not between 0 and 10000 then raise exception 'Invalid tax rate' using errcode='22023'; end if;
  select tax_basis_points into previous from public.courses where id=course for update;
  if not found then raise exception 'Course not found' using errcode='P0002'; end if;
  if previous=basis_points then return; end if;
  update public.courses set tax_basis_points=basis_points where id=course;
  insert into public.staff_audit_log(actor_id,subject_id,resource,operation,changes)
    values (auth.uid(),course,'course_tax','UPDATE',jsonb_build_object('before',previous::numeric/100,'after',basis_points::numeric/100));
end;
$$;
revoke all on function public.set_course_tax(uuid,integer) from public, anon, authenticated;
grant execute on function public.set_course_tax(uuid,integer) to authenticated;

create or replace function public.start_course_order(course uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); price integer; tax integer; order_id uuid; stage text;
begin
  if not public.is_active_account() or not exists (select 1 from public.profiles where id=actor and role='learner')
  then raise exception 'Active learner required' using errcode='42501'; end if;
  perform public.lock_course_account(course,actor);
  if exists (select 1 from public.course_enrolments where learner_id=actor and course_id=course and revoked_at is null)
  then raise exception 'Already enrolled. Contact Worxana to renew access.' using errcode='22023'; end if;
  select o.id,o.status into order_id,stage from public.course_orders o where o.learner_id=actor and o.course_id=course
    and o.status in ('pending','paid','approved');
  if stage='approved' then raise exception 'Contact Worxana to restore this paid enrolment' using errcode='22023'; end if;
  if order_id is not null then return order_id; end if;
  select price_paise,round(price_paise::numeric*tax_basis_points/10000)::integer into price,tax
    from public.courses where id=course and status='published' for share;
  if price is null then raise exception 'Course is not available for payment' using errcode='22023'; end if;
  insert into public.course_orders(course_id,learner_id,amount_paise,tax_paise) values (course,actor,price+tax,tax) returning id into order_id;
  return order_id;
end;
$$;
