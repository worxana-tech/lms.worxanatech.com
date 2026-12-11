export const publicLinks = [
  { label: 'Home', href: '/' },
  { label: 'Practice Desk', href: '/practice' },
  { label: 'Courses', href: '/catalogue', match: '/courses' },
  { label: 'Learning Paths', href: '/learning-paths' },
]

export function workspaceLinks(role) {
  if (role === 'learner') return [
    { links: [
      { label: 'My learning', href: '/dashboard', icon: 'book' },
      { label: 'My orders', href: '/dashboard/orders', icon: 'wallet' },
    ] },
  ]
  return [
    { links: [{ label: 'Overview', href: '/dashboard', icon: 'layers' }] },
    { label: 'Teaching', links: [
      { label: 'Courses', href: '/dashboard/courses', icon: 'book' },
      { label: 'Learning paths', href: '/dashboard/paths', icon: 'route' },
    ] },
    { links: [{ label: 'Learners', href: '/dashboard/learners', icon: 'users' }] },
    ...(role === 'super_admin' ? [
      { label: 'Finance', links: [
        { label: 'Payments and approvals', href: '/dashboard/orders', icon: 'wallet' },
        { label: 'Coupons and settings', href: '/dashboard/commerce', icon: 'tag' },
      ] },
      { label: 'Account access', links: [
        { label: 'Accounts and audit log', href: '/dashboard/access', icon: 'shield' },
        { label: 'Drive sharing', href: '/dashboard/drive-sharing', icon: 'share' },
      ] },
    ] : []),
  ]
}
