import './styles.css'
import './aqua.css'
import './learning.css'
import Link from 'next/link'
import { demoModeEnabled } from '../lib/demo-courses'

export const metadata = {
  title: 'Worxana Technologies | ServiceNow training',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
}

export default function Layout({ children }) {
  return <html lang="en"><body>
    <a href="#main" className="skip-link">Skip to content</a>
    <header className="site-header">
      <div className="shell header-bar">
        <Link href="/" className="brand" aria-label="Worxana Learning Centre home">
          <span className="brand-mark" aria-hidden="true">W</span>
          <span>Worxana<span className="brand-product">Learning Centre</span></span>
        </Link>
        <nav className="site-nav" aria-label="Main navigation">
          <div className="site-sections">
            <Link href="/#practice">Practice desk</Link>
            <Link href="/#catalogue">Courses</Link>
            <Link href={demoModeEnabled() ? '/#paths' : '/learning-paths'}>Learning paths</Link>
          </div>
          <Link href={demoModeEnabled() ? '/demo/roles' : '/dashboard'} className="nav-account">My account</Link>
        </nav>
      </div>
    </header>
    {children}
    <footer className="site-footer"><div className="shell"><span>Worxana Technologies</span>
      <nav aria-label="Policies and contact">
        <Link href="/terms">Terms</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/contact">Contact</Link>
      </nav>
    </div></footer>
  </body></html>
}
