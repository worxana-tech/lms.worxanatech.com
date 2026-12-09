import { NextResponse } from 'next/server'
import { handoutPath, isRecordId, requireLearnerSession } from '../../../../../../lib/course-access'

export async function GET(_request, { params }) {
  const { course, lesson } = await params
  if (!isRecordId(course) || !isRecordId(lesson)) return new Response(null, { status: 404 })
  const { client, user } = await requireLearnerSession()
  const { data: enrolment } = await client.from('course_enrolments').select('course_id')
    .eq('course_id', course).eq('learner_id', user.id).maybeSingle()
  if (!enrolment) return new Response(null, { status: 404 })

  const { data, error } = await client.storage.from('course-handouts')
    .createSignedUrl(handoutPath(course, lesson), 60, { download: true })
  if (error || !data?.signedUrl) return new Response(null, { status: 404 })
  return NextResponse.redirect(data.signedUrl, { headers: { 'Cache-Control': 'private, no-store' } })
}
