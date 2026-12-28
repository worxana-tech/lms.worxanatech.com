import { platformSettings } from '../../../../lib/platform-settings'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { PrintCertificate } from './print'
import { dateInIndia } from '../../../../lib/dates'
import { printableName } from '../../../../lib/pdf-text'
import { Icon } from '../../../icons'
import { certificateDetails } from '../../../../lib/certificate-details'

export const metadata = { title: 'Certificate' }

export default async function Certificate({ params }) {
  const { brand } = await platformSettings()
  const { certificate } = await params
  if (!isRecordId(certificate)) notFound()
  const { client } = await requireLearnerSession()
  const { data, error } = await client.from('course_certificates')
    .select('id,course_id,learner_name,course_title,issued_at,revoked_at,revocation_reason,expires_at,score,grade,hours,signatory_name,signatory_title,signature_path,note')
    .eq('id', certificate).maybeSingle()
  if (error || !data) notFound()
  if (data.revoked_at) return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard">Back to dashboard</Link></p>
    <h1>Certificate revoked</h1><p>{data.learner_name} · {data.course_title}</p><p>{data.revocation_reason}</p>
  </main>
  const [course, signature] = await Promise.all([
    client.from('courses').select('level').eq('id', data.course_id).maybeSingle(),
    data.signature_path ? client.storage.from('certificate-media').createSignedUrl(data.signature_path, 600) : Promise.resolve({ data: null }),
  ])
  const details = certificateDetails({ level: course.data?.level, ...data })
  const expired = data.expires_at && Date.parse(data.expires_at) <= Date.now()
  const printable = printableName(data.learner_name) && printableName(data.course_title)
  return <main id="main" className="shell">
    <p className="no-print"><Link href={`/courses/${data.course_id}`}>Back to course</Link></p>
    {expired && <p className="notice no-print">This certificate expired on {dateInIndia(data.expires_at)}.</p>}
    <article className="panel certificate">
      <p className="subject">{brand.organisation}</p>
      <h1>Certificate of completion</h1>
      <p>Awarded to</p>
      <h2>{data.learner_name}</h2>
      <p>for completing {data.course_title}</p>
      {details && <p className="certificate-details">{details}</p>}
      {data.note && <p className="certificate-note">{data.note}</p>}
      <div className="certificate-signoff">
        <p>Issued <time dateTime={data.issued_at}>{dateInIndia(data.issued_at)}</time>
          {data.expires_at && <><br />{expired ? 'Expired' : 'Valid until'} <time dateTime={data.expires_at}>{dateInIndia(data.expires_at)}</time></>}</p>
        {data.signatory_name && <figure className="certificate-signatory">
          {signature.data?.signedUrl && <img src={signature.data.signedUrl} alt={`Signature of ${data.signatory_name}`} />}
          <figcaption><strong>{data.signatory_name}</strong>{data.signatory_title && <span>{data.signatory_title}</span>}</figcaption>
        </figure>}
      </div>
      <p>Certificate ID <code>{data.id}</code></p>
    </article>
    <div className="account-links no-print">
      {printable
        ? <a className="button invoice-button" href={`/dashboard/certificates/${data.id}/pdf`} download><Icon name="download" />Download certificate (PDF)</a>
        : <PrintCertificate />}
      <Link href={`/certificates/${data.id}`}>Verify this certificate</Link>
    </div>
    {!printable && <p className="hint no-print">Your name or course title uses characters the PDF certificate cannot show yet, so use Print or save as PDF instead.</p>}
  </main>
}
