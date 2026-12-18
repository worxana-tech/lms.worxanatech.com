// One navigation model drives the header, the desktop sidebar and the phone tab bar.

export function publicLinks(account) {
  const learner = account?.role === 'learner' && !account.termsRequired
  return [
    { label: 'Home', learner, href: learner ? '/dashboard' : '/', icon: 'home', exact: true },
    { label: 'Practice', href: learner ? '/dashboard/practice' : '/practice', icon: 'target' },
    { label: 'Courses', learner, href: '/catalogue', match: '/courses', icon: 'compass' },
    { label: 'Learning paths', href: '/learning-paths', icon: 'route' },
  ]
}

const learnerLinks = [
  { label: 'Home', href: '/dashboard', icon: 'home', exact: true },
  { label: 'My courses', href: '/dashboard/learning', icon: 'book' },
  { label: 'Practice', href: '/dashboard/practice', icon: 'target' },
  { label: 'My progress', href: '/dashboard/progress', icon: 'chart' },
  { label: 'Certificates', href: '/dashboard/certificates', icon: 'award' },
  { label: 'My orders', href: '/dashboard/orders', icon: 'wallet' },
  { label: 'Profile', href: '/dashboard/profile', icon: 'user' },
]

export function workspaceLinks(role) {
  if (role === 'learner') return [{ links: learnerLinks }]
  return [
    { links: [
      { label: 'Overview', href: '/dashboard', icon: 'grid', exact: true },
      { label: 'Analytics', href: '/dashboard/analytics', icon: 'chart' },
    ] },
    { label: 'Teaching', links: [
      { label: 'Courses', href: '/dashboard/courses', icon: 'book' },
      { label: 'Learning paths', href: '/dashboard/paths', icon: 'route' },
      { label: 'Practice', href: '/dashboard/practice', icon: 'target' },
      { label: 'Marking', href: '/dashboard/marking', icon: 'pen' },
      { label: 'Certificate requests', href: '/dashboard/certificate-requests', icon: 'award' },
    ] },
    { label: 'People', links: [{ label: 'Learners', href: '/dashboard/learners', icon: 'users' }] },
    ...(role === 'super_admin' ? [
      { label: 'Finance', links: [
        { label: 'Payments', href: '/dashboard/orders', icon: 'wallet' },
        { label: 'Coupons', href: '/dashboard/commerce', icon: 'tag' },
      ] },
      { label: 'Platform', links: [
        { label: 'Platform settings', href: '/dashboard/settings', icon: 'controls' },
      ] },
      { label: 'Account access', links: [
        { label: 'Accounts and audit log', href: '/dashboard/access', icon: 'shield' },
        { label: 'Remove Drive access', href: '/dashboard/drive-sharing', icon: 'share' },
      ] },
    ] : []),
    { label: 'You', links: [{ label: 'Profile', href: '/dashboard/profile', icon: 'user' }] },
  ]
}

// The phone tab bar holds five destinations at most; anything else lives behind "More".
export function tabLinks(account) {
  if (!account || account.termsRequired) return { tabs: [
    { label: 'Home', href: '/', icon: 'home', exact: true },
    { label: 'Practice', href: '/practice', icon: 'target' },
    { label: 'Courses', href: '/catalogue', match: '/courses', icon: 'compass' },
    { label: 'Paths', href: '/learning-paths', icon: 'route' },
    { label: account ? 'Account' : 'Sign in', href: '/account', icon: 'user' },
  ] }
  if (account.role === 'learner') return { tabs: [
    { label: 'Home', learner: true, href: '/dashboard', icon: 'home', exact: true },
    { label: 'My courses', href: '/dashboard/learning', icon: 'book', also: ['/catalogue'] },
    { label: 'Practice', href: '/dashboard/practice', icon: 'target' },
    { label: 'Progress', href: '/dashboard/progress', icon: 'chart' },
    { label: 'Profile', href: '/dashboard/profile', icon: 'user', also: ['/dashboard/certificates', '/dashboard/orders'] },
  ] }
  const finance = account.role === 'super_admin'
  const tabs = [
    { label: 'Overview', href: '/dashboard', icon: 'grid', exact: true },
    { label: 'Courses', href: '/dashboard/courses', icon: 'book' },
    { label: 'Learners', href: '/dashboard/learners', icon: 'users' },
    finance ? { label: 'Payments', href: '/dashboard/orders', icon: 'wallet' } : { label: 'Paths', href: '/dashboard/paths', icon: 'route' },
  ]
  const shown = new Set(tabs.map(tab => tab.href))
  return { tabs, more: workspaceLinks(account.role).flatMap(group => group.links).filter(link => !shown.has(link.href)) }
}

export function isActive(item, path) {
  if (/^\/courses\/[^/]+\/(lessons|quiz)(\/|$)/.test(path) && item.learner) return item.href === '/dashboard'
  if (item.exact) return path === item.href
  return [item.href, item.match, ...(item.also ?? [])].filter(Boolean)
    .some(base => path === base || path.startsWith(base + '/'))
}
