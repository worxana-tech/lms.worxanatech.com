'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { LinkPending } from './navigation-feedback'
import { publicCourseTabs, sectionTabs, staffLinks } from './navigation'

export function SectionTabs({ label, tabs }) {
  return <nav className="section-tabs" aria-label={label}>
    {tabs.map(tab => <Link key={tab.href} className="transition-link" href={tab.href} aria-current={tab.current ? 'page' : undefined}>
      {tab.label}<LinkPending />
    </Link>)}
  </nav>
}

// Lives in the dashboard layout, so the row stays still while the page below loads.
export function StaffTabs({ role }) {
  const path = usePathname()
  const row = sectionTabs(staffLinks(role), path, useSearchParams())
  return row && <SectionTabs label={row.label + ' pages'} tabs={row.tabs} />
}

export function PublicCourseTabs() {
  const row = publicCourseTabs(usePathname())
  return row && <SectionTabs label="Courses pages" tabs={row.tabs} />
}
