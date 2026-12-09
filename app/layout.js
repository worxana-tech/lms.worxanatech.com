import './styles.css'
import Link from 'next/link'

export const metadata = {
  title: 'Worxana Technologies | ServiceNow training',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
}

export default function Layout({ children }) {
  return <html lang="en"><body>
    <a href="#main" className="skip-link">Skip to content</a>
    <header>
      <div className="shell header-bar">
        <Link href="/" className="brand">Worxana Technologies</Link>
        <nav aria-label="Main navigation">
          <Link href="/">Courses</Link>
          <Link href="/dashboard">My account</Link>
        </nav>
      </div>
    </header>
    {children}
  </body></html>
}
