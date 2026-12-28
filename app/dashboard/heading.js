import Link from 'next/link'
import { Icon } from '../icons'

export function PageHeading({ section, title, description, children }) {
  return <header className="workspace-title">
    <div>{section && <p className="dash-date">{section}</p>}<h1>{title}</h1>{description && <p className="hint">{description}</p>}</div>
    {children}
  </header>
}

export function EmptyState({ icon, href, action, children }) {
  return <div className="workspace-empty"><Icon name={icon} /><p>{children}</p>
    <Link className="button secondary" href={href}>{action}</Link>
  </div>
}
