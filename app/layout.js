import './styles.css'
import Link from 'next/link'
import { demoModeEnabled } from '../lib/demo-courses'

export const metadata = {
  title: 'Worxana Technologies | ServiceNow training',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
}

export default function Layout({ children }) {
  return <html lang="en"><body>
    <a href="#main" className="skip-link">Skip to content</a>
    <header>
      <div className="shell header-bar">
        <Link href="/" className="brand"><span className="brand-mark" aria-hidden="true">W</span><span>Worxana<span className="brand-product">Learning Centre</span></span></Link>
        <nav aria-label="Main navigation">
          <Link href="/#catalogue">Courses</Link>
          {!demoModeEnabled() && <Link href="/learning-paths">Learning paths</Link>}
          <Link href={demoModeEnabled() ? '/demo/roles' : '/dashboard'} className="nav-account">My account</Link>
        </nav>
      </div>
    </header>
    {children}
    <footer className="site-footer"><div className="shell"><span>Worxana Technologies</span><Link href="/#catalogue">Course catalogue</Link></div></footer>
  </body></html>
}
