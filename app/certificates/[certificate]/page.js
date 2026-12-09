import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { sessionClient } from '../../../lib/supabase'

export default async function VerifyCertificate({ params }) {
  const { certificate } = await params
  if (!isRecordId(certificate)) notFound()
  const client = await sessionClient()
  if (!client) notFound()
  const { data, error } = await client.rpc('verify_course_certificate', { certificate }).maybeSingle()
  if (error || !data) notFound()
  return <main id="main" className="shell">
    <h1>Certificate verified</h1>
    <section className="panel">
      <h2>{data.course_title}</h2>
      <p>Worxana Technologies issued this completion certificate on <time dateTime={data.issued_at}>{data.issued_at.slice(0, 10)}</time>.</p>
    </section>
  </main>
}
