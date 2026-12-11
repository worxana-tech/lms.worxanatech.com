import './styles.css'
import './learning.css'
import Link from 'next/link'
import { Inter, Instrument_Serif } from 'next/font/google'
import { demoModeEnabled } from '../lib/demo-courses'
import { accountCaptcha } from '../lib/account-captcha'
import { googleSignInEnabled } from '../lib/transport'
import { LoginDialog } from './account/login-dialog'
import { GlassSpotlight } from './glass-spotlight'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' })

export const metadata = {
  title: 'Worxana Technologies | ServiceNow training',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
}

export const viewport = { themeColor: '#eef1f8' }

export default function Layout({ children }) {
  return <html lang="en" className={`${inter.variable} ${serif.variable}`}><body>
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <div className="shell header-bar">
        <Link href="/" className="brand" aria-label="Worxana Learning Centre home">
          <span className="brand-mark" aria-hidden="true">W</span>
          <span>Worxana<span className="brand-product">Learning Centre</span></span>
        </Link>
        <nav className="site-nav" aria-label="Main navigation">
          <div className="site-sections">
            <Link href="/practice">Practice desk</Link>
            <Link href="/catalogue">Courses</Link>
            <Link href="/learning-paths">Learning paths</Link>
          </div>
          <LoginDialog demo={demoModeEnabled()} google={googleSignInEnabled()} siteKey={accountCaptcha().siteKey} />
        </nav>
      </div>
    </header>
    {children}
    <footer className="site-footer"><div className="shell">
      <div className="footer-brand"><strong>Worxana Technologies</strong><span>ServiceNow training, Guntur · © {new Date().getFullYear()}</span></div>
      <nav aria-label="Policies and contact">
        <Link href="/terms">Terms</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/contact">Contact</Link>
      </nav>
    </div></footer>
    <GlassSpotlight />
  </body></html>
}
