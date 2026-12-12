-- Public presentation only. Deployment credentials never belong in this row.
create table public.platform_settings (
  singleton boolean primary key default true check (singleton),
  id uuid not null default gen_random_uuid() unique, -- stable subject for capture_staff_change
  short_name text not null check (char_length(short_name) between 1 and 26 and short_name = btrim(short_name) and short_name ~ '[^[:space:]]'),
  product_name text check (char_length(product_name) between 1 and 40 and product_name = btrim(product_name) and product_name ~ '[^[:space:]]'),
  legal_name text not null check (char_length(legal_name) between 1 and 90 and legal_name = btrim(legal_name) and legal_name ~ '[^[:space:]]'),
  footer_line text check (char_length(footer_line) between 1 and 110 and footer_line = btrim(footer_line) and footer_line ~ '[^[:space:]]'),
  support_email text not null check (char_length(support_email) between 1 and 120 and support_email = btrim(support_email) and support_email ~ '[^[:space:]]'),
  support_phone text check (char_length(support_phone) between 1 and 20 and support_phone = btrim(support_phone) and support_phone ~ '[^[:space:]]'),
  support_address text check (char_length(support_address) between 1 and 300 and support_address = btrim(support_address) and support_address ~ '[^[:space:]]'),
  invoice_name text check (char_length(invoice_name) between 1 and 90 and invoice_name = btrim(invoice_name) and invoice_name ~ '[^[:space:]]'),
  invoice_address text check (char_length(invoice_address) between 1 and 160 and invoice_address = btrim(invoice_address) and invoice_address ~ '[^[:space:]]'),
  invoice_email text check (char_length(invoice_email) between 1 and 100 and invoice_email = btrim(invoice_email) and invoice_email ~ '[^[:space:]]'),
  invoice_gstin text check (char_length(invoice_gstin) between 1 and 15 and invoice_gstin = btrim(invoice_gstin) and invoice_gstin ~ '[^[:space:]]'),
  upi_vpa text check (char_length(upi_vpa) between 1 and 100 and upi_vpa = btrim(upi_vpa) and upi_vpa ~ '[^[:space:]]'),
  upi_name text check (char_length(upi_name) between 1 and 90 and upi_name = btrim(upi_name) and upi_name ~ '[^[:space:]]'),
  hero_eyebrow text check (char_length(hero_eyebrow) between 1 and 70 and hero_eyebrow = btrim(hero_eyebrow) and hero_eyebrow ~ '[^[:space:]]'),
  hero_headline text check (char_length(hero_headline) between 1 and 100 and hero_headline = btrim(hero_headline) and hero_headline ~ '[^[:space:]]'),
  hero_highlight text check (char_length(hero_highlight) between 1 and 60 and hero_highlight = btrim(hero_highlight) and hero_highlight ~ '[^[:space:]]'),
  hero_intro text check (char_length(hero_intro) between 1 and 340 and hero_intro = btrim(hero_intro) and hero_intro ~ '[^[:space:]]'),
  card_1_title text check (char_length(card_1_title) between 1 and 48 and card_1_title = btrim(card_1_title) and card_1_title ~ '[^[:space:]]'),
  card_1_text text check (char_length(card_1_text) between 1 and 180 and card_1_text = btrim(card_1_text) and card_1_text ~ '[^[:space:]]'),
  card_2_title text check (char_length(card_2_title) between 1 and 48 and card_2_title = btrim(card_2_title) and card_2_title ~ '[^[:space:]]'),
  card_2_text text check (char_length(card_2_text) between 1 and 180 and card_2_text = btrim(card_2_text) and card_2_text ~ '[^[:space:]]'),
  card_3_title text check (char_length(card_3_title) between 1 and 48 and card_3_title = btrim(card_3_title) and card_3_title ~ '[^[:space:]]'),
  card_3_text text check (char_length(card_3_text) between 1 and 180 and card_3_text = btrim(card_3_text) and card_3_text ~ '[^[:space:]]'),
  card_4_title text check (char_length(card_4_title) between 1 and 48 and card_4_title = btrim(card_4_title) and card_4_title ~ '[^[:space:]]'),
  card_4_text text check (char_length(card_4_text) between 1 and 180 and card_4_text = btrim(card_4_text) and card_4_text ~ '[^[:space:]]'),
  logo_path text,
  dark_logo_path text,
  qr_path text,
  check (support_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  check (invoice_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  check (support_phone ~ '^[+0-9 ()-]+$' and regexp_replace(support_phone, '[ ()-]', '', 'g') ~ '^([+]?91|0)?[1-9][0-9]{9}$'),
  check (invoice_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  check (upi_vpa ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z0-9][a-zA-Z0-9_-]*$'),
  check (hero_highlight is null or (hero_headline is not null and right(hero_headline, char_length(hero_highlight)) = hero_highlight)),
  check (logo_path ~ '^logo/[0-9a-f-]{36}[.](png|jpg|webp)$'),
  check (dark_logo_path ~ '^dark_logo/[0-9a-f-]{36}[.](png|jpg|webp)$'),
  check (qr_path ~ '^qr/[0-9a-f-]{36}[.](png|jpg|webp)$')
);

-- UPI_PAYEE_VPA and UPI_PAYEE_NAME remain deployment fallbacks.
insert into public.platform_settings (
  short_name,
  product_name,
  legal_name,
  footer_line,
  support_email,
  support_phone,
  support_address,
  invoice_name,
  invoice_address,
  invoice_email,
  invoice_gstin,
  upi_vpa,
  upi_name,
  hero_eyebrow,
  hero_headline,
  hero_highlight,
  hero_intro,
  card_1_title,
  card_1_text,
  card_2_title,
  card_2_text,
  card_3_title,
  card_3_text,
  card_4_title,
  card_4_text
) values (
  'Worxana',
  'Learning Centre',
  'Worxana Technologies LLP',
  'ServiceNow training, Guntur',
  'info@worxanatech.com',
  '+91 95026 49393',
  'Ground Floor, 3-29-13/24/A, Krishna Nagar
Guntur, Andhra Pradesh 522006',
  'Worxana Technologies LLP',
  'Ground Floor, 3-29-13/24/A, Krishna Nagar, Guntur, Andhra Pradesh 522006',
  'info@worxanatech.com',
  null,
  null,
  null,
  'Worxana Learning Centre',
  'Build skills for what’s next.',
  'what’s next.',
  'Learn ServiceNow through practical courses, hands-on exercises, and paths for the role you want to grow into.',
  'Live classes',
  'Join scheduled sessions on Google Meet, with your attendance recorded.',
  'Learn at your pace',
  'Lessons, notes and class recordings in one place, whenever you need them.',
  'Assessments',
  'Timed course assessments that show exactly where you stand.',
  'Certificates',
  'Complete a course and earn a certificate anyone can verify online.'
);

alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from public, anon, authenticated;
grant select on public.platform_settings to anon, authenticated;
create policy read_platform_settings on public.platform_settings for select to anon, authenticated using (true);
create trigger platform_settings_audit after update on public.platform_settings
  for each row execute function public.capture_staff_change();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('platform-media','platform-media',true,2097152,array['image/png','image/jpeg','image/webp']);
create policy platform_media_read on storage.objects for select to anon, authenticated using (bucket_id='platform-media');
create policy platform_media_upload on storage.objects for insert to authenticated with check (
  bucket_id='platform-media' and (select public.is_super_admin())
  and name ~ '^(logo|dark_logo|qr)/[0-9a-f-]{36}[.](png|jpg|webp)$'
  and coalesce((metadata->>'size')::bigint,0) <= case when name like 'qr/%' then 2097152 else 1048576 end
  and coalesce(metadata->>'mimetype','image/png') in ('image/png','image/jpeg','image/webp')
);
create policy platform_media_delete on storage.objects for delete to authenticated using (
  bucket_id='platform-media' and (select public.is_super_admin())
  and not exists (select from public.platform_settings where name in (logo_path,dark_logo_path,qr_path))
);

-- Serialize edits. Only the supplied fields change. Return the displaced paths
-- from the locked row so concurrent uploads cannot delete a newer replacement.
create function public.save_platform_settings(changes jsonb) returns jsonb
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
    qr_path=candidate.qr_path
  where singleton;
  return jsonb_build_object('logo_path',previous.logo_path,'dark_logo_path',previous.dark_logo_path,'qr_path',previous.qr_path);
exception when check_violation or not_null_violation then
  raise exception 'Invalid platform settings' using errcode='22023';
end;
$$;
revoke all on function public.save_platform_settings(jsonb) from public, anon, authenticated;
grant execute on function public.save_platform_settings(jsonb) to authenticated;
