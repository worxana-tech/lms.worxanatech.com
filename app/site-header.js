'use client'

import { useBrand } from './brand-context'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, useContext, useLayoutEffect, useCallback, useEffect, useId, useRef, useState } from 'react'
import { m } from 'motion/react'
import { signOut } from './account/actions'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'
import { NotificationFeed } from './notification-feed'
import { isActive, publicLinks, tabLinks, workspaceLinks } from './navigation'
import { Sheet } from './sheet'
import { ThemeToggle } from './theme-toggle'

function NavigationLink({ item, path, prefetch, showIcon = false }) {
  const active = isActive(item, path)
  return <Link className="transition-link" href={item.href} prefetch={prefetch}
    aria-current={active ? (path === item.href ? 'page' : 'location') : undefined}>
    {showIcon && item.icon && <Icon name={item.icon} />}<span>{item.label}</span><LinkPending />
  </Link>
}

function WorkspaceLinks({ role, path, prefetch }) {
  return workspaceLinks(role).map(group => <div className="navigation-group" key={group.links[0].href}>
    {group.label && <p>{group.label}</p>}
    {group.links.map(item => <NavigationLink key={item.href} item={item} path={path} prefetch={prefetch} showIcon />)}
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

function Brand() {
  const brand = useBrand()
  return <Link href="/" className="brand" aria-label={brand.full + ' home'}>
    <BrandMark />
    <span>{brand.short}{brand.product && <span className="brand-product">{brand.product}</span>}</span>
  </Link>
}

export function BrandMark({ className = 'brand-mark' }) {
  const id = 'wx' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const { logo, darkLogo } = useBrand()
  if (logo || darkLogo) return <span className="platform-logo" data-dark={darkLogo ? 'yes' : undefined}>
    {logo ? <img className={className} src={logo} alt="" /> : <DefaultMark className={className} id={id} />}
    {darkLogo && <img className={className} src={darkLogo} alt="" />}
  </span>
  return <DefaultMark className={className} id={id} />
}

function DefaultMark({ className, id }) {
  return <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={id + "f"} x1="6" y1="4" x2="42" y2="46" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8b7bff" /><stop offset=".55" stopColor="#6246ea" /><stop offset="1" stopColor="#14b8a6" />
      </linearGradient>
      <linearGradient id={id + "s"} x1="24" y1="2" x2="24" y2="26" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#fff" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#${id}f)`} />
    <rect x="2" y="2" width="44" height="22" rx="14" fill={`url(#${id}s)`} />
    <path d="M12.5 16.5 17.8 32l6.2-12.4L30.2 32l5.3-15.5" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

function initialsOf(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || 'W'
}

// Small popover menu. Closes on outside press, Escape and navigation.
function AccountMenu({ account, workspaceLabel }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const outside = event => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const escape = event => { if (event.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  return <div className="identity-menu" ref={ref}>
    <button type="button" className="identity-button" aria-expanded={open} aria-haspopup="menu" aria-label="Account menu"
      onClick={() => setOpen(value => !value)}>
      <span className="identity-initials" aria-hidden="true">{initialsOf(account.name)}</span>
      <span className="identity-name">{account.name.trim().split(/\s+/)[0]}</span>
      <svg className="identity-chevron" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {open && <m.div className="navigation-popover" role="menu" onClick={event => { if (event.target.closest('a')) setOpen(false) }}
      initial={{ opacity: 0, y: -6, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
      <p className="account-menu-name">{account.name}</p>
      {!account.termsRequired && <>
        <Link role="menuitem" href="/dashboard" prefetch={false}><Icon name="home" />{workspaceLabel}</Link>
        <Link role="menuitem" href="/dashboard/profile" prefetch={false}><Icon name="user" />Profile</Link>
      </>}
      <form action={signOut}><button role="menuitem" type="submit"><Icon name="logout" />Sign out</button></form>
    </m.div>}
  </div>
}

function NotificationButton() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return <>
    <button type="button" className="icon-button notification-button" aria-label="Notifications" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}><Icon name="bell" /></button>
    <Sheet open={open} onClose={close} title="Notifications" className="notification-sheet">
      <NotificationFeed />
    </Sheet>
  </>
}

function TabBar({ account, path }) {
  const { tabs, more } = tabLinks(account)
  const [moreOpen, setMoreOpen] = useState(false)
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const moreActive = more?.some(item => isActive(item, path))
  const items = more ? [...tabs, { label: 'More', icon: 'more', more: true }] : tabs
  return <>
    <nav className="tab-bar" aria-label="Tab bar">
      {items.map(item => {
        const active = item.more ? moreActive : isActive(item, path)
        const inner = <>
          {active && <m.span layoutId="tab-bubble" className="tab-bubble" aria-hidden="true"
            transition={{ type: 'spring', stiffness: 480, damping: 36, mass: .7 }} />}
          <Icon name={item.icon} /><span>{item.label}</span>
        </>
        return item.more
          ? <button key="more" type="button" className="tab-item" aria-current={active ? 'page' : undefined}
            aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>{inner}</button>
          : <Link key={item.href} href={item.href} className="tab-item" aria-current={active ? 'page' : undefined}>{inner}</Link>
      })}
    </nav>
    {more && <Sheet open={moreOpen} onClose={closeMore} title="More" side="bottom">
      <nav className="sheet-links" aria-label="More pages" onClick={event => { if (event.target.closest('a')) closeMore() }}>
        {more.map(item => <Link key={item.href} href={item.href} aria-current={isActive(item, path) ? 'page' : undefined}>
          <Icon name={item.icon} /><span>{item.label}</span><Icon name="chevronRight" className="row-chevron" />
        </Link>)}
      </nav>
      <p className="sheet-section">Public site</p>
      <nav className="sheet-links" aria-label="Public site" onClick={event => { if (event.target.closest('a')) closeMore() }}>
        {publicLinks(account).filter(item => !['/', '/dashboard'].includes(item.href)).map(item => <Link key={item.href} href={item.href}>
          <Icon name={item.icon} /><span>{item.label}</span><Icon name="chevronRight" className="row-chevron" />
        </Link>)}
      </nav>
    </Sheet>}
  </>
}

// The course page has already checked access. Share only the active path with
// the persistent menus, clearing it when this page leaves the screen.
const CourseNavigation = createContext(null)

export function EnrolledCourse({ course }) {
  const setPath = useContext(CourseNavigation)
  useLayoutEffect(() => {
    setPath('/courses/' + course)
    return () => setPath(null)
  }, [course, setPath])
  return null
}

export function SiteHeader({ account, demo, children }) {
  const [enrolledPath, setEnrolledPath] = useState(null)
  const path = usePathname()
  const accountPage = path === '/account' || path.startsWith('/account/')
  const learner = account?.role === 'learner' && !account.termsRequired
  const workspaceLabel = account?.role === 'learner' ? 'My learning' : 'Workspace'
  const links = publicLinks(account)
  const menuPath = learner && path === enrolledPath ? '/dashboard' : path
  return <>
    <header className="site-header centre-header">
      <div className="shell header-bar">
        <Brand />
        <nav className="centre-nav" aria-label="Main navigation">
          {links.map(item => <NavigationLink key={item.href} item={item} path={menuPath} />)}
          {account && !learner && !account.termsRequired && <NavigationLink item={{ label: workspaceLabel, href: '/dashboard' }} path={path} />}
          {demo && <NavigationLink item={{ label: 'Demo', href: '/demo/roles' }} path={path} prefetch={false} />}
        </nav>
        <div className="header-controls">
          <ThemeToggle />
          {!account ? !accountPage && <Link className="button header-sign-in transition-link" href="/account">Sign in<LinkPending /></Link> : <>
            {learner && <NotificationButton key={'notifications:' + path} />}
            <AccountMenu key={'account:' + path} account={account} workspaceLabel={workspaceLabel} />
          </>}
        </div>
      </div>
    </header>
    <TabBar account={account} path={menuPath} />
    <CourseNavigation value={setEnrolledPath}>{children}</CourseNavigation>
  </>
}
