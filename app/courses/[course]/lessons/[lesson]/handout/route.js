import { NextResponse } from 'next/server'
import { handoutPath, isRecordId, requireLearnerSession } from '../../../../../../lib/course-access'

export async function GET(_request, { params }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) return new Response(null, { status: 404 })
  const { client } = await requireLearnerSession()
  const { data: access } = await client.rpc('has_course_access', { course })
  if (!access) return new Response(null, { status: 404 })
  const { data: entry } = await client.from('lessons').select('handout_version,is_special').eq('course_id', course).eq('id', lesson)
    .eq('published', true).eq('has_handout', true).maybeSingle()
  if (!entry) return new Response(null, { status: 404 })
  if (entry.is_special) {
    const { data, error } = await client.functions.invoke('special-handout', {
      body: { course, lesson }, headers: { Accept: 'application/pdf' },
    })
    if (error || !(data instanceof Blob)) return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
    return new Response(data, { headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="handout.pdf"', 'Cache-Control': 'private, no-store',
    } })
  }

  const { data, error } = await client.storage.from('course-handouts')
    .createSignedUrl(handoutPath(course, lesson, entry.handout_version), 60, { download: 'handout.pdf' })
  if (error || !data?.signedUrl) return new Response(null, { status: 404 })
  return NextResponse.redirect(data.signedUrl, { headers: { 'Cache-Control': 'private, no-store' } })
}
