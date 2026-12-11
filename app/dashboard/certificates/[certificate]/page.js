import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isRecordId, requireLearnerSession } from '../../../../lib/course-access'
import { PrintCertificate } from './print'
import { dateInIndia } from '../../../../lib/dates'
import { printableName } from '../../../../lib/pdf-text'
import { Icon } from '../../../icons'

export default async function Certificate({ params }) {
  const { certificate } = await params
  if (!isRecordId(certificate)) notFound()
  const { client } = await requireLearnerSession()
  const { data, error } = await client.from('course_certificates').select('id,course_id,learner_name,course_title,issued_at,revoked_at,revocation_reason')
    .eq('id', certificate).maybeSingle()
  if (error || !data) notFound()
  if (data.revoked_at) return <main id="main" className="shell">
    <p className="crumbs"><Link href="/dashboard">Back to dashboard</Link></p>
    <h1>Certificate revoked</h1><p>{data.learner_name} · {data.course_title}</p><p>{data.revocation_reason}</p>
  </main>
  return <main id="main" className="shell">
    <p className="no-print"><Link href={`/courses/${data.course_id}`}>Back to course</Link></p>
    <article className="panel certificate">
      <p className="subject">Worxana Technologies</p>
      <h1>Certificate of completion</h1>
      <p>Awarded to</p>
      <h2>{data.learner_name}</h2>
      <p>for completing {data.course_title}</p>
      <p>Issued <time dateTime={data.issued_at}>{dateInIndia(data.issued_at)}</time></p>
      <p>Certificate ID <code>{data.id}</code></p>
    </article>
    <div className="account-links no-print">
      {(printableName(data.learner_name) && printableName(data.course_title))
        ? <a className="button invoice-button" href={`/dashboard/certificates/${data.id}/pdf`} download><Icon name="download" />Download certificate (PDF)</a>
        : <PrintCertificate />}
      <Link href={`/certificates/${data.id}`}>Verify this certificate</Link>
    </div>
    {!(printableName(data.learner_name) && printableName(data.course_title)) && <p className="hint no-print">Your name or course title uses characters the PDF certificate cannot show yet, so use Print or save as PDF instead.</p>}
  </main>
}
