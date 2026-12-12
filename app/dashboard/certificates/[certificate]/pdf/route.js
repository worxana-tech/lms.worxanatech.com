import { platformSettings } from '../../../../../lib/platform-settings'
import { isRecordId, requireLearnerSession } from '../../../../../lib/course-access'
import { dateInIndia } from '../../../../../lib/dates'
import { trustedOrigin, isHostedDeployment } from '../../../../../lib/transport'
import { buildCertificatePdf, certificateFileName, printableName } from '../../../../../lib/certificate'
import { certificateDetails } from '../../../../../lib/certificate-details'

// GET /dashboard/certificates/:certificate/pdf -> the holder's certificate as a landscape A4 PDF.
// Row-level security only returns the signed-in learner's own, unrevoked certificates.
export async function GET(request, { params }) {
  const { certificate } = await params
  if (!isRecordId(certificate)) return missing()
  const { client } = await requireLearnerSession()
  const { data, error } = await client.from('course_certificates')
    .select('id,course_id,learner_name,course_title,issued_at,revoked_at,expires_at,score,grade,hours,signatory_name,signatory_title,signature_path,note')
    .eq('id', certificate).maybeSingle()
  if (error) return new Response('The certificate could not be generated. Try again shortly.', { status: 503 })
  if (!data || data.revoked_at) return missing()
  if (!printableName(data.learner_name) || !printableName(data.course_title)) {
    return new Response('This name or course title cannot be shown in the PDF certificate. Use Print or save as PDF on the certificate page.', { status: 422 })
  }

  const [course, signature] = await Promise.all([
    client.from('courses').select('level').eq('id', data.course_id).maybeSingle(),
    data.signature_path ? client.storage.from('certificate-media').download(data.signature_path) : Promise.resolve({ data: null }),
  ])
  const details = certificateDetails({ level: course.data?.level, ...data })
  const configuredOrigin = trustedOrigin(process.env.APP_URL)
  if (!configuredOrigin && isHostedDeployment()) return new Response('Certificate verification is temporarily unavailable.', { status: 503 })
  const origin = configuredOrigin ?? new URL(request.url).origin
  const { brand } = await platformSettings()
  const now = new Date()
  let bytes
  try {
    ;({ bytes } = await buildCertificatePdf({
    issuer: { name: brand.legal, brand: brand.full, short: brand.short, logo: brand.logo },
    certificate: {
      ...data, issued_on: dateInIndia(data.issued_at), details: details || null,
      expires_on: data.expires_at ? dateInIndia(data.expires_at) : null,
      signature: signature.data ? {
        bytes: new Uint8Array(await signature.data.arrayBuffer()), type: data.signature_path.endsWith('.png') ? 'image/png' : 'image/jpeg',
      } : null,
    },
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
      'Content-Disposition': `attachment; filename="${certificateFileName(data.course_title, brand.filename)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function missing() {
  return new Response('Certificate not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
}
