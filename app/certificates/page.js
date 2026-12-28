import { platformSettings } from '../../lib/platform-settings'
import { CheckForm } from './check-form'

export async function generateMetadata() {
  const { brand } = await platformSettings()
  return { title: 'Check a certificate', description: `Check that a certificate from ${brand.organisation} is genuine, using its ID or link and the holder’s name.` }
}

export default function CheckCertificate() {
  return <main id="main" className="shell">
    <h1>Check a certificate</h1>
    <p>Enter the certificate ID or its link, and the name printed on it.</p>
    <CheckForm />
  </main>
}
