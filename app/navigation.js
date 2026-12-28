// The only list of menu links. It drives the header, the staff side menu, the
// phone tab bar, the name menu and the tab rows inside a link.

const courseTabs = [
  { label: 'All courses', href: '/catalogue' },
  { label: 'Learning paths', href: '/learning-paths' },
]

const visitorLinks = [
  { label: 'Home', href: '/', icon: 'home' },
  { label: 'Courses', href: '/catalogue', icon: 'compass', tabs: courseTabs, also: ['/courses'] },
  { label: 'Practice', href: '/practice', icon: 'target' },
]

const learnerLinks = [
  { label: 'Home', href: '/dashboard', icon: 'home' },
  { label: 'My courses', href: '/dashboard/learning', icon: 'book', also: ['/catalogue', '/learning-paths', '/courses'] },
  { label: 'Practice', href: '/dashboard/practice', icon: 'target', also: ['/practice'] },
  { label: 'Progress', href: '/dashboard/progress', icon: 'chart' },
]

const teachingLinks = [
  { label: 'Overview', href: '/dashboard', icon: 'grid' },
  { label: 'Courses', href: '/dashboard/courses', icon: 'book', tabs: [
    { label: 'Courses', href: '/dashboard/courses' },
    { label: 'Learning paths', href: '/dashboard/paths' },
    { label: 'Practice', href: '/dashboard/practice' },
  ] },
  { label: 'Learners', href: '/dashboard/learners', icon: 'users', tabs: [
    { label: 'Learners', href: '/dashboard/learners' },
    { label: 'Marking', href: '/dashboard/marking' },
    { label: 'Certificate requests', href: '/dashboard/certificate-requests' },
  ] },
]
const analytics = { label: 'Analytics', href: '/dashboard/analytics', icon: 'chart' }
const ownerLinks = [
  { label: 'Payments', href: '/dashboard/orders', icon: 'wallet', tabs: [
    { label: 'Payments', href: '/dashboard/orders' },
    { label: 'Coupons', href: '/dashboard/commerce' },
  ] },
  { label: 'Settings', href: '/dashboard/settings', icon: 'controls', tabs: [
    { label: 'Platform', href: '/dashboard/settings' },
    { label: 'Accounts', href: '/dashboard/access' },
    { label: 'Audit log', href: '/dashboard/access?view=log' },
    { label: 'Drive access', href: '/dashboard/drive-sharing' },
  ] },
]
// The analytics page adds the chosen filters to these. Revenue is for the Super Admin.
export const analyticsTabs = [{ label: 'Overview', tab: 'overview' }, { label: 'Courses', tab: 'courses' },
  { label: 'Quizzes', tab: 'quizzes' }, { label: 'Revenue', tab: 'revenue' }]

const signedIn = account => Boolean(account) && !account.termsRequired
export const isLearner = account => signedIn(account) && account.role === 'learner'
export const isStaff = account => signedIn(account) && ['admin', 'super_admin'].includes(account.role)
const pathOf = href => href.split('?')[0]
const inside = (path, base) => path === base || path.startsWith(base === '/' ? '//' : base + '/')

export function staffLinks(role) {
  if (role === 'super_admin') return [...teachingLinks, { ...analytics, tabs: analyticsTabs }, ...ownerLinks]
  return role === 'admin' ? [...teachingLinks, analytics] : []
}

export function headerLinks(account, path, demo = false) {
  if (isLearner(account)) return learnerLinks
  if (isStaff(account)) return inside(path, '/dashboard') ? []
    : [...visitorLinks, { label: 'Workspace', href: '/dashboard', icon: 'grid' }]
  return demo ? [...visitorLinks, { label: 'Demo', href: '/demo/roles', icon: 'layers', prefetch: false }] : visitorLinks
}

// The phone tab bar holds five places at most; anything else sits behind "More".
export function tabLinks(account) {
  if (isLearner(account)) return { tabs: learnerLinks, more: [] }
  if (isStaff(account)) {
    const links = staffLinks(account.role)
    if (links.length < 5) return { tabs: links, more: [] }
    const behind = ['Analytics', 'Settings']
    return { tabs: links.filter(link => !behind.includes(link.label)), more: links.filter(link => behind.includes(link.label)) }
  }
  return { tabs: [...visitorLinks, { label: account ? 'Account' : 'Sign in', href: '/account', icon: 'user' }], more: [] }
}

// Links in the name menu. "Dark mode" and "Sign out" are actions, so the menu adds them.
export function accountLinks(account) {
  if (isLearner(account)) return { before: [
    { label: 'Certificates', href: '/dashboard/certificates', icon: 'award' },
    { label: 'My orders', href: '/dashboard/orders', icon: 'wallet' },
    { label: 'Profile', href: '/dashboard/profile', icon: 'user' },
  ], after: [] }
  if (isStaff(account)) return {
    before: [{ label: 'Profile', href: '/dashboard/profile', icon: 'user' }],
    after: [{ label: 'View public site', href: '/', icon: 'globe' }],
  }
  return { before: [], after: [] }
}

// The one link that owns this page: the closest match wins, so Overview and Home
// keep the workspace pages that no other link holds, such as Profile.
export function activeLink(links, path) {
  let best = null
  let length = 0
  for (const link of links) {
    for (const base of [link.href, ...(link.also ?? []), ...(link.tabs ?? []).map(tab => tab.href).filter(Boolean)].map(pathOf)) {
      if (inside(path, base) && base.length > length) { best = link; length = base.length }
    }
  }
  return best
}

// Tab rows belong to list pages only. Create screens and editors have their own header.
export function sectionTabs(links, path, query = new URLSearchParams()) {
  const link = links.find(item => item.tabs?.some(tab => tab.href && pathOf(tab.href) === path))
  if (!link) return null
  const log = path === '/dashboard/access' && query.get('view') === 'log'
  if (!log && ['create', 'settings'].includes(query.get('view'))) return null
  if ((path === '/dashboard/paths' && query.get('path')) ||
    (path === '/dashboard/commerce' && (query.get('coupon') || query.get('learner')))) return null
  const current = log ? path + '?view=log' : path
  return { label: link.label, tabs: link.tabs.map(tab => ({ ...tab, current: tab.href === current })) }
}

export const publicCourseTabs = path => sectionTabs(visitorLinks, path)
