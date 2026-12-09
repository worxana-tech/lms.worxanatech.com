-- A purchase-backed handout is served through the authenticated Edge Function.
alter policy course_handout_access on storage.objects using (bucket_id='course-handouts' and (
  (select public.is_course_staff()) or exists (select 1 from public.lessons l
    where l.published and l.has_handout and not l.is_special and public.has_lesson_access(l.course_id,l.id)
    and storage.objects.name=l.course_id::text || '/' || l.id::text || '/' || coalesce(l.handout_version::text,'handout') || '.pdf')
));
