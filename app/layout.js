import './styles.css'
import './learning.css'
import './centre.css'
import './form-controls.css'
import './ios.css'
import './assessment.css'
import Link from 'next/link'
import { cookies } from 'next/headers'
import { Inter, Instrument_Serif } from 'next/font/google'
import { demoModeEnabled } from '../lib/demo-courses'
import { getAccountSession } from '../lib/course-access'
import { SiteHeader } from './site-header'
import { GlassSpotlight } from './glass-spotlight'
import { MotionProvider } from './motion'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif-face', display: 'swap' })

export const metadata = {
  title: 'Worxana Technologies | ServiceNow training',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
  applicationName: 'Worxana',
  appleWebApp: { capable: true, title: 'Worxana', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eef0f7' },
    { media: '(prefers-color-scheme: dark)', color: '#07070d' },
  ],
}

export default async function Layout({ children }) {
  const [{ user, role, termsRequired }, jar] = await Promise.all([getAccountSession(), cookies()])
  const savedTheme = jar.get('theme')?.value
  const theme = savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : undefined
  const fullName = user?.user_metadata?.full_name
  const name = (typeof fullName === 'string' && fullName.trim()) || user?.email || 'Account'
  return <html lang="en" data-theme={theme} className={`${inter.variable} ${serif.variable}`}><body>
    <MotionProvider>
      <a href="#main" className="skip-link">Skip to content</a>
      <SiteHeader account={user ? { name, role, termsRequired } : null} demo={demoModeEnabled()} />
      {children}
      <footer className="site-footer"><div className="shell">
        <div className="footer-brand"><strong>Worxana Technologies</strong><span>ServiceNow training, Guntur · © {new Date().getFullYear()}</span></div>
        <nav aria-label="Policies and contact">
          <Link href="/terms" prefetch={false}>Terms</Link>
          <Link href="/privacy" prefetch={false}>Privacy</Link>
          <Link href="/contact" prefetch={false}>Contact</Link>
        </nav>
      </div></footer>
    </MotionProvider>
    <GlassSpotlight />
  </body></html>
}
