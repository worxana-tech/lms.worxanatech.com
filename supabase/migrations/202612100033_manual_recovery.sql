create function public.record_manual_recovery(account_email text, reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare target_id uuid; target_email text;
begin
  if not public.is_super_admin() then
    raise exception 'Super Admin access required' using errcode = '42501';
  end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then
    raise exception 'A verification note is required' using errcode = '22023';
  end if;
  select u.id, u.email into target_id, target_email
  from auth.users u join public.profiles p on p.id = u.id
  where lower(u.email) = lower(btrim(account_email)) and p.role = 'learner'
    and p.deactivated_at is null;
  if target_id is null then
    raise exception 'Active learner not found' using errcode = 'P0002';
  end if;
  insert into public.staff_audit_log(actor_id, subject_id, resource, operation, changes)
  values (auth.uid(), target_id, 'manual_recovery', 'INSERT',
    jsonb_build_object('reason', btrim(reason), 'state', 'Recovery link requested after phone verification'));
  return target_email;
end;
$$;
revoke all on function public.record_manual_recovery(text,text) from public, anon, authenticated;
grant execute on function public.record_manual_recovery(text,text) to authenticated;
