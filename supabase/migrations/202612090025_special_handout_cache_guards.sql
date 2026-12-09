-- Expiring access needs a fresh authorization check on every new download.
alter policy course_handout_access on storage.objects using (bucket_id='course-handouts' and (
  (select public.is_course_staff()) or exists (select 1 from public.lessons l where l.published and l.has_handout
    and public.has_lesson_access(l.course_id,l.id)
    and (not l.is_special or (storage.allow_any_operation(array['object.get_authenticated','object.get_authenticated_info'])
      and storage.objects.metadata->>'cacheControl'='max-age=0, private, no-store'))
    and storage.objects.name=l.course_id::text || '/' || l.id::text || '/' || coalesce(l.handout_version::text,'handout') || '.pdf')
));
