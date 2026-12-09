alter table public.courses add column default_access_days integer
  check (default_access_days between 1 and 3650);

grant insert(default_access_days), update(default_access_days) on public.courses to authenticated;

create function public.apply_course_access_default() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.expires_at is null then
    select new.granted_at + make_interval(days => c.default_access_days)
      into new.expires_at from public.courses c where c.id=new.course_id;
  end if;
  return new;
end;
$$;
revoke all on function public.apply_course_access_default() from public, anon, authenticated;

create trigger course_enrolment_default_expiry before insert on public.course_enrolments
for each row execute function public.apply_course_access_default();
