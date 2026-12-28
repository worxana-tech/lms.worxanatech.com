-- Social addresses for the footer. All start empty, and an empty one is not shown.
alter table public.platform_settings
  add column social_linkedin text check (length(social_linkedin) between 1 and 200
    and social_linkedin ~ '^https://([a-z0-9-]+\.)*linkedin\.com(/[^[:space:]"''<>]*)?$'),
  add column social_instagram text check (length(social_instagram) between 1 and 200
    and social_instagram ~ '^https://([a-z0-9-]+\.)*instagram\.com(/[^[:space:]"''<>]*)?$'),
  add column social_youtube text check (length(social_youtube) between 1 and 200
    and social_youtube ~ '^https://([a-z0-9-]+\.)*(youtube\.com|youtu\.be)(/[^[:space:]"''<>]*)?$'),
  add column social_facebook text check (length(social_facebook) between 1 and 200
    and social_facebook ~ '^https://([a-z0-9-]+\.)*facebook\.com(/[^[:space:]"''<>]*)?$');

-- Serialize edits. Only the supplied fields change. Return the displaced paths
-- from the locked row so concurrent uploads cannot delete a newer replacement.
create or replace function public.save_platform_settings(changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  previous public.platform_settings;
  candidate public.platform_settings;
  field text;
begin
  if not public.is_super_admin() then raise exception 'Super Admin access required' using errcode='42501'; end if;
  if changes is null or jsonb_typeof(changes)<>'object' or changes='{}'::jsonb then
    raise exception 'Invalid settings' using errcode='22023';
  end if;
  select * into strict previous from public.platform_settings where singleton for update;
  for field in select jsonb_object_keys(changes) loop
    if field in ('id','singleton') or not (to_jsonb(previous) ? field)
      or jsonb_typeof(changes->field) not in ('string','null') then
      raise exception 'Invalid setting' using errcode='22023';
    end if;
    if field in ('logo_path','dark_logo_path','qr_path') and changes->>field is not null
      and not exists (select from storage.objects where bucket_id='platform-media' and name=changes->>field) then
      raise exception 'Image missing' using errcode='P0002';
    end if;
  end loop;
  candidate := jsonb_populate_record(previous,changes);
  update public.platform_settings set
    short_name=candidate.short_name,
    product_name=candidate.product_name,
    legal_name=candidate.legal_name,
    footer_line=candidate.footer_line,
    support_email=candidate.support_email,
    support_phone=candidate.support_phone,
    support_address=candidate.support_address,
    invoice_name=candidate.invoice_name,
    invoice_address=candidate.invoice_address,
    invoice_email=candidate.invoice_email,
    invoice_gstin=candidate.invoice_gstin,
    upi_vpa=candidate.upi_vpa,
    upi_name=candidate.upi_name,
    hero_eyebrow=candidate.hero_eyebrow,
    hero_headline=candidate.hero_headline,
    hero_highlight=candidate.hero_highlight,
    hero_intro=candidate.hero_intro,
    card_1_title=candidate.card_1_title,
    card_1_text=candidate.card_1_text,
    card_2_title=candidate.card_2_title,
    card_2_text=candidate.card_2_text,
    card_3_title=candidate.card_3_title,
    card_3_text=candidate.card_3_text,
    card_4_title=candidate.card_4_title,
    card_4_text=candidate.card_4_text,
    logo_path=candidate.logo_path,
    dark_logo_path=candidate.dark_logo_path,
    qr_path=candidate.qr_path,
    social_linkedin=candidate.social_linkedin,
    social_instagram=candidate.social_instagram,
    social_youtube=candidate.social_youtube,
    social_facebook=candidate.social_facebook
  where singleton;
  return jsonb_build_object('logo_path',previous.logo_path,'dark_logo_path',previous.dark_logo_path,'qr_path',previous.qr_path);
exception when check_violation or not_null_violation then
  raise exception 'Invalid platform settings' using errcode='22023';
end;
$$;
revoke all on function public.save_platform_settings(jsonb) from public, anon, authenticated;
grant execute on function public.save_platform_settings(jsonb) to authenticated;
