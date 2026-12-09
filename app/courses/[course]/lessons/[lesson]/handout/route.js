import { NextResponse } from 'next/server'
import { handoutPath, isRecordId, requireLearnerSession } from '../../../../../../lib/course-access'

export async function GET(_request, { params }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) return new Response(null, { status: 404 })
  const { client } = await requireLearnerSession()
  const { data: access } = await client.rpc('has_course_access', { course })
  if (!access) return new Response(null, { status: 404 })
  const { data: entry } = await client.from('lessons').select('handout_version').eq('course_id', course).eq('id', lesson)
    .eq('published', true).eq('has_handout', true).maybeSingle()
  if (!entry) return new Response(null, { status: 404 })

  const { data, error } = await client.storage.from('course-handouts')
    .createSignedUrl(handoutPath(course, lesson, entry.handout_version), 60, { download: 'handout.pdf' })
  if (error || !data?.signedUrl) return new Response(null, { status: 404 })
  return NextResponse.redirect(data.signedUrl, { headers: { 'Cache-Control': 'private, no-store' } })
}
