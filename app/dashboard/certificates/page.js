import { platformSettings } from '../../../lib/platform-settings'
import { redirect } from 'next/navigation'
import { requireLearnerSession } from '../../../lib/course-access'
import { CertificateCelebration } from '../certificate-celebration'
import { CertificateGallery } from '../learner-widgets'

export async function generateMetadata() {
  const { brand } = await platformSettings()
  return { title: 'Certificates | ' + brand.short }
}

export default async function Certificates() {
  const { client, user, role } = await requireLearnerSession()
  if (role !== 'learner') redirect('/dashboard')
  const { data, error } = await client.from('course_certificates').select('id,course_title,issued_at,expires_at')
    .eq('learner_id', user.id).order('issued_at', { ascending: false })
  return <main id="main" className="dashboard-overview certificates-page">
    <header className="page-title-row">
      <div>
        <p className="dash-date">{data?.length ?? 0} earned</p>
        <h1>Certificates</h1>
      </div>
    </header>
    <p className="page-lede">Each certificate has a public link that employers can open to check it’s genuine. Download the PDF from the certificate page.</p>
    {error ? <p className="notice" role="status">Certificates could not be loaded. Refresh the page to try again.</p>
      : <CertificateGallery certificates={data} />}
    <CertificateCelebration certificates={data ?? []} />
  </main>
}
