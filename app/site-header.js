'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef } from 'react'
import { signOut } from './account/actions'
import { Icon } from './icons'
import { publicLinks, workspaceLinks } from './navigation'

function NavigationLink({ item, path }) {
  const section = item.match || item.href
  const active = path === item.href || (item.href !== '/' && item.href !== '/dashboard' &&
    (path === section || path.startsWith(section + '/')))
  return <Link href={item.href} aria-current={active ? (path === item.href ? 'page' : 'location') : undefined}>
    {item.icon && <Icon name={item.icon} />}{item.label}
  </Link>
}

function WorkspaceLinks({ role, path }) {
  return workspaceLinks(role).map(group => <div className="navigation-group" key={group.links[0].href}>
    {group.label && <p>{group.label}</p>}
    {group.links.map(item => <NavigationLink key={item.href} item={item} path={path} />)}
  </div>)
}

export function WorkspaceSidebar({ role }) {
  const path = usePathname()
  return <aside className="workspace-sidebar">
    <nav aria-label={role === 'learner' ? 'Learning navigation' : 'Staff navigation'}>
      <WorkspaceLinks role={role} path={path} />
    </nav>
  </aside>
}

function Disclosure({ label, children, className, accessibleLabel }) {
  const ref = useRef(null)
  useEffect(() => {
    const details = ref.current
    const closeOutside = event => {
      if (details.open && !details.contains(event.target)) details.open = false
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [])
  return <details ref={ref} className={'nav-disclosure ' + className} onKeyDown={event => {
    if (event.key === 'Escape' && ref.current.open) {
      event.preventDefault()
      ref.current.open = false
      ref.current.querySelector('summary').focus()
    }
  }}>
    <summary aria-label={accessibleLabel}>{label}</summary>
    <div className="navigation-popover" onClick={event => {
      if (event.target.closest('a')) ref.current.open = false
    }}>{children}</div>
  </details>
}

function Brand() {
  return <Link href="/" className="brand" aria-label="Worxana Learning Centre home">
    <span className="brand-mark" aria-hidden="true">W</span>
    <span>Worxana<span className="brand-product">Learning Centre</span></span>
  </Link>
}

export function SiteHeader({ account, demo }) {
  const path = usePathname()
  const accountPage = path === '/account' || path.startsWith('/account/')
  const workspace = Boolean(account && !account.termsRequired && (path === '/dashboard' || path.startsWith('/dashboard/')))
  const workspaceLabel = account?.role === 'learner' ? 'My learning' : 'Workspace'
  const initials = account?.name.split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()
  return <header className="site-header centre-header">
    <div className="shell header-bar">
      <Brand />
      <nav className="centre-nav" aria-label="Main navigation">
        {(workspace ? publicLinks.slice(0, 1) : publicLinks).map(item => <NavigationLink key={item.href} item={item} path={path} />)}
      </nav>
      <div className="header-controls">
        {!account ? !accountPage && <Link className="button header-sign-in" href="/account">Sign in</Link> : <>
          {!workspace && !account.termsRequired && <Link className="header-workspace" href="/dashboard">{workspaceLabel}</Link>}
          <Disclosure key={'account:' + path} className="identity-menu" accessibleLabel="Account menu"
            label={<><span className="identity-initials" aria-hidden="true">{initials || 'W'}</span><span className="identity-name">{account.name}</span></>}>
            <p className="account-menu-name">{account.name}</p>
            {!account.termsRequired && <><Link href="/dashboard">{workspaceLabel}</Link><Link href="/dashboard/profile">Profile</Link></>}
            <form action={signOut}><button type="submit">Sign out</button></form>
          </Disclosure>
        </>}
        <Disclosure key={'navigation:' + path} className="mobile-navigation" label="Menu">
          <nav aria-label="Mobile navigation">
            {(workspace ? publicLinks.slice(0, 1) : publicLinks).map(item => <NavigationLink key={item.href} item={item} path={path} />)}
            {workspace && <WorkspaceLinks role={account.role} path={path} />}
            {!workspace && account && !account.termsRequired && <Link href="/dashboard">{workspaceLabel}</Link>}
            {demo && <Link href="/demo/roles">Demo accounts</Link>}
          </nav>
        </Disclosure>
      </div>
    </div>
  </header>
}
