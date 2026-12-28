import { platformSettings } from '../../../lib/platform-settings'
import { notFound } from 'next/navigation'
import { isRecordId } from '../../../lib/course-access'
import { VerificationForm } from './verification-form'

export const metadata = { title: 'Check a certificate' }

export default async function VerifyCertificate({ params }) {
  const { brand } = await platformSettings()
  const { certificate } = await params
  if (!isRecordId(certificate)) notFound()
  return <main id="main" className="shell">
    <h1>Verify a {brand.short} certificate</h1>
    <p>Enter the holder’s name as it appears on the certificate.</p>
    <VerificationForm certificate={certificate} />
  </main>
}
