-- A null price and free_enrolment=false can mean an untouched draft or staff-only access.
-- Record an explicit decision without changing any existing course or supplying a default.
alter table public.courses add column price_chosen_at timestamptz;
revoke update(price_chosen_at),insert(price_chosen_at) on public.courses from authenticated,anon;

create function public.choose_course_price(course uuid, price integer, allow_free boolean,
  returning_kind text, returning_value integer, basis_points integer, reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if price is null and basis_points is distinct from 0 then raise exception 'Tax requires a price' using errcode='22023'; end if;
  -- These functions check all limits, lock the course and audit changes. Commit both or neither.
  perform public.set_course_commerce(course,price,allow_free,null,returning_kind,returning_value,reason);
  perform public.set_course_tax(course,basis_points);
  update public.courses set price_chosen_at=now() where id=course;
end;
$$;
revoke all on function public.choose_course_price(uuid,integer,boolean,text,integer,integer,text) from public,anon;
grant execute on function public.choose_course_price(uuid,integer,boolean,text,integer,integer,text) to authenticated;
