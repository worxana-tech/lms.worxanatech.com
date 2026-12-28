import Link from 'next/link'
import { socialNetworks } from '../lib/social-links'
import { Icon } from './icons'

function Group({ title, children }) {
  return <nav aria-label={title}><p className="footer-title">{title}</p><ul>{children}</ul></nav>
}

// Staff keep the short footer. Visitors and learners get every public page.
export function SiteFooter({ settings, short }) {
  const { brand, footer_line, support_email: email, support_phone: phone } = settings
  const social = socialNetworks.filter(network => settings[network.field])
  const organisation = <div className="footer-brand"><strong>{brand.organisation}</strong>
    <span>{footer_line && footer_line + ' · '}© {new Date().getFullYear()}</span></div>
  if (short) return <footer className="site-footer"><div className="shell">
    {organisation}
    <nav aria-label="Policies and contact">
      <Link href="/terms" prefetch={false}>Terms</Link>
      <Link href="/privacy" prefetch={false}>Privacy</Link>
      <Link href="/contact" prefetch={false}>Contact</Link>
    </nav>
  </div></footer>
  return <footer className="site-footer is-full"><div className="shell">
    {organisation}
    <Group title="Learn">
      <li><Link href="/catalogue" prefetch={false}>Courses</Link></li>
      <li><Link href="/learning-paths" prefetch={false}>Learning paths</Link></li>
      <li><Link href="/practice" prefetch={false}>Practice</Link></li>
    </Group>
    <Group title="Help">
      <li><Link href="/certificates" prefetch={false}>Check a certificate</Link></li>
      <li><Link href="/contact" prefetch={false}>Contact</Link></li>
      {phone && <li><a href={'tel:' + phone.replace(/[^+0-9]/g, '')}>{phone}</a></li>}
      {email && <li><a href={'mailto:' + email}>{email}</a></li>}
    </Group>
    <Group title="Policies">
      <li><Link href="/terms" prefetch={false}>Terms</Link></li>
      <li><Link href="/privacy" prefetch={false}>Privacy</Link></li>
    </Group>
    {social.length > 0 && <Group title="Social">
      {social.map(network => <li key={network.field}>
        <a href={settings[network.field]} target="_blank" rel="noopener noreferrer" aria-label={`${brand.short} on ${network.name}`}>
          <Icon name={network.icon} /><span>{network.name}</span></a>
      </li>)}
    </Group>}
  </div></footer>
}
