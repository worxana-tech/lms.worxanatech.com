import { PageHeading } from '../heading'
import Link from 'next/link'
import { requireSuperAdmin } from '../../../lib/course-access'
import { platformSettings } from '../../../lib/platform-settings'
import { deploymentFields, sections, images } from '../../../lib/platform-fields'
import { paymentDetails } from '../../../lib/platform-payment'
import { SectionForm } from './section-form'

const titles = { brand: 'Brand', support: 'Support contact', invoices: 'Invoices', payments: 'Payments', home: 'Home page' }

export default async function SettingsPage() {
  const [row, hours] = await Promise.all([platformSettings(), requireSuperAdmin().then(({ client }) =>
    client.from('checkout_settings').select('payment_window_hours').single())])
  if (row.unavailable) throw new Error('Settings unavailable')
  const inherited = Object.entries(deploymentFields).filter(([, key]) => process.env[key]?.trim()).map(([name]) => name)
  const previews = { logo_path: row.brand.logo, dark_logo_path: row.brand.darkLogo, qr_path: paymentDetails(row).image }
  return <main id="main" className="shell workspace-page platform-settings">
    <PageHeading section="Platform" title="Platform settings" description="These details are public. Save each section separately." />
    <nav className="settings-links" aria-label="Settings sections">
      {Object.entries(titles).map(([key, label]) => <a key={key} href={'#' + key}>{label}</a>)}
    </nav>
    {Object.entries(titles).map(([section, title]) => {
      const values = Object.fromEntries([...sections[section], ...(images[section] || [])].map(([key]) => [key, row[key]]))
      return <SectionForm key={section} section={section} title={title} values={values} previews={previews} inherited={inherited}>
        {section === 'payments' && <p className="hint">Hours to pay · {hours.data?.payment_window_hours ?? 'Unavailable'} · <Link href="/dashboard/commerce?view=settings">Edit payment window</Link></p>}
        {section === 'invoices' && <p className="hint">This document stays titled “Invoice”. A GST tax invoice needs {row.brand.short}’s accountant to confirm place of supply and the CGST/SGST/IGST split.</p>}
      </SectionForm>
    })}
  </main>
}
