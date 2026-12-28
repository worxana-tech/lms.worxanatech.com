import { PageHeading } from '../heading'
import Link from 'next/link'
import { requireSuperAdmin } from '../../../lib/course-access'
import { platformSettings } from '../../../lib/platform-settings'
import { deploymentFields, sections, images } from '../../../lib/platform-fields'
import { paymentDetails } from '../../../lib/platform-payment'
import { LegacyHomeLinks } from '../../legacy-home-links'
import { SectionForm } from './section-form'

const titles = { brand: 'Brand', support: 'Support contact', invoices: 'Invoices', payments: 'Payments', home: 'Home page' }
const address = topic => '/dashboard/settings?topic=' + topic
const oldLinks = Object.fromEntries(Object.keys(titles).map(topic => ['#' + topic, address(topic)]))

export const metadata = { title: 'Platform settings' }

export default async function SettingsPage({ searchParams }) {
  const { topic } = await searchParams
  const section = typeof topic === 'string' && Object.hasOwn(titles, topic) ? topic : 'brand'
  const { client } = await requireSuperAdmin()
  const [row, hours] = await Promise.all([platformSettings(),
    section === 'payments' ? client.from('checkout_settings').select('payment_window_hours').single() : null])
  if (row.unavailable) throw new Error('Settings unavailable')
  const inherited = Object.entries(deploymentFields).filter(([, key]) => process.env[key]?.trim()).map(([name]) => name)
  const previews = { logo_path: row.brand.logo, dark_logo_path: row.brand.darkLogo, qr_path: paymentDetails(row).image }
  const values = Object.fromEntries([...sections[section], ...(images[section] || [])].map(([key]) => [key, row[key]]))
  return <main id="main" className="shell workspace-page platform-settings">
    <LegacyHomeLinks destinations={oldLinks} />
    <PageHeading section="Settings" title="Platform settings" description="These details are public. Save each topic separately." />
    <nav className="quiz-tabs" aria-label="Settings topics">
      {Object.entries(titles).map(([key, label]) =>
        <Link key={key} href={address(key)} aria-current={key === section ? 'page' : undefined}>{label}</Link>)}
    </nav>
    <SectionForm key={section} section={section} title={titles[section]} values={values} previews={previews} inherited={inherited}>
      {section === 'payments' && <p className="hint">Hours to pay · {hours.data?.payment_window_hours ?? 'Unavailable'} · <Link href="/dashboard/commerce?view=settings">Edit payment window</Link></p>}
      {section === 'invoices' && <p className="hint">This document stays titled “Invoice”. A GST tax invoice needs {row.brand.short}’s accountant to confirm place of supply and the CGST/SGST/IGST split.</p>}
    </SectionForm>
  </main>
}
