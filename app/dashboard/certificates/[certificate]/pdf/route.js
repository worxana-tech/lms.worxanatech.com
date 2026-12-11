import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { dateInIndia } from '../../../../../lib/dates'
import { trustedOrigin, isHostedDeployment } from '../../../../../lib/transport'
import { buildCertificatePdf, certificateFileName, printableName } from '../../../../../lib/certificate'
import { courseLength } from '../../../../course-length'

// GET /dashboard/certificates/:certificate/pdf -> the holder's certificate as a landscape A4 PDF.
// Row-level security only returns the signed-in learner's own, unrevoked certificates.
export async function GET(request, { params }) {
  const { certificate } = await params
  if (!isRecordId(certificate)) return missing()
  const { client } = await requireLearnerSession()
  const { data, error } = await client.from('course_certificates')
    .select('id,course_id,learner_name,course_title,issued_at,revoked_at').eq('id', certificate).maybeSingle()
  if (error) return new Response('The certificate could not be generated. Try again shortly.', { status: 503 })
  if (!data || data.revoked_at) return missing()
  if (!printableName(data.learner_name) || !printableName(data.course_title)) {
    return new Response('This name or course title cannot be shown in the PDF certificate. Use Print or save as PDF on the certificate page.', { status: 422 })
  }

  const course = await client.from('courses').select('level,duration_minutes').eq('id', data.course_id).maybeSingle()
  const level = course.data?.level
  const details = [level && `${level[0].toUpperCase()}${level.slice(1)} level`,
    course.data?.duration_minutes > 0 && `${courseLength(course.data.duration_minutes)} of learning`].filter(Boolean).join(' · ')
  const configuredOrigin = trustedOrigin(process.env.APP_URL)
  if (!configuredOrigin && isHostedDeployment()) return new Response('Certificate verification is temporarily unavailable.', { status: 503 })
  const origin = configuredOrigin ?? new URL(request.url).origin
  const now = new Date()
  let bytes
  try {
    ;({ bytes } = await buildCertificatePdf({
    certificate: { ...data, issued_on: dateInIndia(data.issued_at), details: details || null },
    verifyUrl: `${origin}/certificates/${data.id}`,
    now,
    }))
  } catch (error) {
    if (['CERTIFICATE_TITLE_TOO_LONG', 'CERTIFICATE_NAME_TOO_LONG'].includes(error.message)) return new Response('This name or course title is too long for the PDF certificate. Use Print or save as PDF on the certificate page.', { status: 422 })
    throw error
  }
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${certificateFileName(data.course_title)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function missing() {
  return new Response('Certificate not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
}
