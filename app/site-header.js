'use client'

import { useBrand } from './brand-context'

import Form from 'next/form'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { m } from 'motion/react'
import { signOut } from './account/actions'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'
import { NotificationFeed } from './notification-feed'
import { accountLinks, activeLink, headerLinks, isLearner, isStaff, staffLinks, tabLinks } from './navigation'
import { Sheet } from './sheet'
import { WaitingButton } from './staff-waiting'
import { DarkModeItem, ThemeToggle } from './theme-toggle'

function NavigationLinks({ links, path, showIcon = false }) {
  const active = activeLink(links, path)
  return links.map(item => <Link key={item.href} className="transition-link" href={item.href} prefetch={item.prefetch}
    aria-current={item === active ? 'page' : undefined}>
    {showIcon && <Icon name={item.icon} />}<span>{item.label}</span><LinkPending />
  </Link>)
}

export function WorkspaceSidebar({ role }) {
  const path = usePathname()
  return <aside className="workspace-sidebar">
    <nav className="navigation-group" aria-label="Staff navigation"><NavigationLinks links={staffLinks(role)} path={path} showIcon /></nav>
  </aside>
}

function Brand({ account }) {
  const brand = useBrand()
  const [href, place] = isLearner(account) ? ['/dashboard', ' learning home'] : isStaff(account) ? ['/dashboard', ' overview'] : ['/', ' home']
  return <Link href={href} className="brand" aria-label={brand.full + place}>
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

// Small popover menu. Closes on outside press, Escape, leaving it with Tab and navigation.
function AccountMenu({ account }) {
  const ref = useRef(null)
  const focusFirst = useRef(false)
  const [open, setOpen] = useState(false)
  const items = () => [...(ref.current?.querySelectorAll('[role^="menuitem"]') ?? [])]
  useEffect(() => {
    if (!open) return
    if (focusFirst.current) items()[0]?.focus()
    const outside = event => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const escape = event => { if (event.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  function move(event) {
    const list = items()
    const index = list.indexOf(document.activeElement)
    const next = { ArrowDown: (index + 1) % list.length, ArrowUp: (index <= 0 ? list.length : index) - 1, Home: 0, End: list.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    list[next]?.focus()
  }
  const { before, after } = accountLinks(account)
  const row = item => <Link key={item.href} role="menuitem" href={item.href} prefetch={false}><Icon name={item.icon} />{item.label}</Link>
  return <div className="identity-menu" ref={ref}
    onBlur={event => { if (event.relatedTarget && !ref.current?.contains(event.relatedTarget)) setOpen(false) }}>
    <button type="button" className="identity-button" aria-expanded={open} aria-haspopup="menu" aria-label="Account menu"
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); if (open) items()[0]?.focus(); else { focusFirst.current = true; setOpen(true) } } }}
      onClick={event => { focusFirst.current = event.detail === 0; setOpen(value => !value) }}>
      <span className="identity-initials" aria-hidden="true">{initialsOf(account.name)}</span>
      <span className="identity-name">{account.name.trim().split(/\s+/)[0]}</span>
      <svg className="identity-chevron" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {open && <m.div className="navigation-popover" role="menu" aria-label="Account" onKeyDown={move}
      onClick={event => { if (event.target.closest('a')) setOpen(false) }}
      initial={{ opacity: 0, y: -6, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
      <p className="account-menu-name">{account.name}</p>
      {before.map(row)}
      {!account.termsRequired && <DarkModeItem />}
      {after.map(row)}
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

function StaffSearch({ field }) {
  return <>
    {field && <Form className="header-search" action="/dashboard/search" role="search" prefetch={false}>
      <Icon name="search" />
      <input type="search" name="search" aria-label="Search the workspace" placeholder="Search" maxLength={120} />
    </Form>}
    <Link className={'icon-button header-search-link' + (field ? '' : ' always')} href="/dashboard/search" prefetch={false} aria-label="Search the workspace">
      <Icon name="search" /></Link>
  </>
}

function TabBar({ account, path }) {
  const { tabs, more } = tabLinks(account)
  const [moreOpen, setMoreOpen] = useState(false)
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const current = activeLink([...tabs, ...more], path)
  const items = more.length ? [...tabs, { label: 'More', icon: 'more', more: true }] : tabs
  return <>
    <nav className="tab-bar" aria-label="Tab bar">
      {items.map(item => {
        const active = item.more ? more.includes(current) : item === current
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
    {more.length > 0 && <Sheet open={moreOpen} onClose={closeMore} title="More" side="bottom">
      <nav className="sheet-links" aria-label="More pages" onClick={event => { if (event.target.closest('a')) closeMore() }}>
        {more.map(item => <Link key={item.href} href={item.href} aria-current={item === current ? 'page' : undefined}>
          <Icon name={item.icon} /><span>{item.label}</span><Icon name="chevronRight" className="row-chevron" />
        </Link>)}
      </nav>
    </Sheet>}
  </>
}

export function SiteHeader({ account, demo, children }) {
  const path = usePathname()
  const accountPage = path === '/account' || path.startsWith('/account/')
  const learner = isLearner(account)
  const staff = isStaff(account)
  const links = headerLinks(account, path, demo)
  return <>
    <header className="site-header centre-header">
      <div className="shell header-bar">
        <Brand account={account} />
        {links.length > 0 && <nav className="centre-nav" aria-label="Main navigation"><NavigationLinks links={links} path={path} /></nav>}
        <div className="header-controls">
          {!learner && !staff && <ThemeToggle />}
          {!account ? !accountPage && <Link className="button header-sign-in transition-link" href="/account">Sign in<LinkPending /></Link> : <>
            {staff && <StaffSearch field={links.length === 0} />}
            {learner && <NotificationButton key={'notifications:' + path} />}
            {staff && <WaitingButton />}
            <AccountMenu key={'account:' + path} account={account} />
          </>}
        </div>
      </div>
    </header>
    <TabBar account={account} path={path} />
    {children}
  </>
}
