'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { signOut } from './account/actions'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'
import { NotificationFeed } from './notification-feed'
import { publicLinks, workspaceLinks } from './navigation'

function NavigationLink({ item, path, prefetch }) {
  const section = item.match || item.href
  const active = path === item.href || (item.href !== '/' && item.href !== '/dashboard' &&
    (path === section || path.startsWith(section + '/')))
  return <Link className="transition-link" href={item.href} prefetch={prefetch} aria-current={active ? (path === item.href ? 'page' : 'location') : undefined}>
    {item.icon && <Icon name={item.icon} />}{item.label}<LinkPending />
  </Link>
}

function WorkspaceLinks({ role, path, prefetch }) {
  return workspaceLinks(role).map(group => <div className="navigation-group" key={group.links[0].href}>
    {group.label && <p>{group.label}</p>}
    {group.links.map(item => <NavigationLink key={item.href} item={item} path={path} prefetch={prefetch} />)}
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

function Disclosure({ label, children, className, accessibleLabel, onOpenChange }) {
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
  return <details ref={ref} className={'nav-disclosure ' + className}
    onToggle={onOpenChange && (event => onOpenChange(event.currentTarget.open))} onKeyDown={event => {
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

function NotificationBell() {
  const [open, setOpen] = useState(false)
  return <Disclosure className="notification-menu" accessibleLabel="Notifications" onOpenChange={setOpen}
    label={<Icon name="bell" />}>
    {open && <NotificationFeed />}
  </Disclosure>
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
        {!account ? !accountPage && <Link className="button header-sign-in transition-link" href="/account">Sign in<LinkPending /></Link> : <>
          {!workspace && !account.termsRequired && <Link className="header-workspace transition-link" href="/dashboard">{workspaceLabel}<LinkPending /></Link>}
          {account.role === 'learner' && !account.termsRequired && <NotificationBell key={'notifications:' + path} />}
          <Disclosure key={'account:' + path} className="identity-menu" accessibleLabel="Account menu"
            label={<><span className="identity-initials" aria-hidden="true">{initials || 'W'}</span><span className="identity-name">{account.name}</span></>}>
            <p className="account-menu-name">{account.name}</p>
            {!account.termsRequired && <><NavigationLink item={{ label: workspaceLabel, href: "/dashboard" }} path={path} prefetch={false} /><Link href="/dashboard/profile" prefetch={false}>Profile</Link></>}
            <form action={signOut}><button type="submit">Sign out</button></form>
          </Disclosure>
        </>}
        <Disclosure key={'navigation:' + path} className="mobile-navigation" label="Menu">
          <nav aria-label="Mobile navigation">
            {(workspace ? publicLinks.slice(0, 1) : publicLinks).map(item => <NavigationLink key={item.href} item={item} path={path} />)}
            {workspace && <WorkspaceLinks role={account.role} path={path} prefetch={false} />}
            {!workspace && account && !account.termsRequired && <NavigationLink item={{ label: workspaceLabel, href: "/dashboard" }} path={path} />}
            {demo && <Link href="/demo/roles" prefetch={false}>Demo accounts</Link>}
          </nav>
        </Disclosure>
      </div>
    </div>
  </header>
}
