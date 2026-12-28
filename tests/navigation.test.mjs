import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { accountLinks, activeLink, analyticsTabs, headerLinks, sectionTabs, staffLinks, tabLinks } from '../app/navigation.js'
import { staffWaiting } from '../lib/staff-waiting.js'
import { certificateId } from '../lib/certificate-id.js'
import { shortDescription } from '../lib/page-text.js'

const account = (role, termsRequired = false) => ({ role, termsRequired })
const labels = links => links.map(link => link.label)
const tabNames = (role, label) => labels(staffLinks(role).find(link => link.label === label).tabs ?? [])
// Every address a role can reach from its main links, their tab rows and the name menu.
const reach = (main, menu) => [
  ...main.flatMap(link => [link.href, ...(link.tabs ?? []).map(tab => tab.href ?? '/dashboard/analytics?tab=' + tab.tab)]),
  ...menu.before.map(link => link.href), ...menu.after.map(link => link.href),
]

test('each role has exactly these menu links', () => {
  assert.deepEqual(labels(headerLinks(null, '/')), ['Home', 'Courses', 'Practice'])
  assert.deepEqual(labels(headerLinks(null, '/', true)), ['Home', 'Courses', 'Practice', 'Demo'])
  assert.deepEqual(labels(tabLinks(null).tabs), ['Home', 'Courses', 'Practice', 'Sign in'])

  const learner = account('learner')
  assert.deepEqual(labels(headerLinks(learner, '/dashboard')), ['Home', 'My courses', 'Practice', 'Progress'])
  assert.deepEqual(headerLinks(learner, '/'), headerLinks(learner, '/dashboard'), 'the learner menu is the same on every page')
  assert.deepEqual(labels(tabLinks(learner).tabs), ['Home', 'My courses', 'Practice', 'Progress'])
  assert.deepEqual(tabLinks(learner).more, [])
  assert.deepEqual(labels(accountLinks(learner).before), ['Certificates', 'My orders', 'Profile'])
  assert.deepEqual(staffLinks('learner'), [])

  assert.deepEqual(labels(staffLinks('admin')), ['Overview', 'Courses', 'Learners', 'Analytics'])
  assert.deepEqual(labels(tabLinks(account('admin')).tabs), ['Overview', 'Courses', 'Learners', 'Analytics'])
  assert.deepEqual(tabLinks(account('admin')).more, [])

  assert.deepEqual(labels(staffLinks('super_admin')), ['Overview', 'Courses', 'Learners', 'Analytics', 'Payments', 'Settings'])
  assert.deepEqual(labels(tabLinks(account('super_admin')).tabs), ['Overview', 'Courses', 'Learners', 'Payments'])
  assert.deepEqual(labels(tabLinks(account('super_admin')).more), ['Analytics', 'Settings'])

  for (const role of ['admin', 'super_admin']) {
    assert.deepEqual(headerLinks(account(role), '/dashboard/courses'), [], 'staff have one menu inside the workspace')
    assert.deepEqual(labels(headerLinks(account(role), '/')), ['Home', 'Courses', 'Practice', 'Workspace'])
    assert.deepEqual(labels([...accountLinks(account(role)).before, ...accountLinks(account(role)).after]), ['Profile', 'View public site'])
    assert.deepEqual(tabNames(role, 'Courses'), ['Courses', 'Learning paths', 'Practice'])
    assert.deepEqual(tabNames(role, 'Learners'), ['Learners', 'Marking', 'Certificate requests'])
  }
  assert.deepEqual(tabNames('super_admin', 'Payments'), ['Payments', 'Coupons'])
  assert.deepEqual(tabNames('super_admin', 'Settings'), ['Platform', 'Accounts', 'Audit log', 'Drive access'])
  assert.deepEqual(labels(analyticsTabs), ['Overview', 'Courses', 'Quizzes', 'Revenue'])
})

test('an account that has not accepted the terms only gets the public menu', () => {
  for (const role of ['learner', 'admin', 'super_admin']) {
    const waiting = account(role, true)
    assert.deepEqual(labels(headerLinks(waiting, '/account')), ['Home', 'Courses', 'Practice'])
    assert.deepEqual(labels(tabLinks(waiting).tabs), ['Home', 'Courses', 'Practice', 'Account'])
    assert.deepEqual(accountLinks(waiting), { before: [], after: [] })
  }
})

test('an Admin menu never names a page only the Super Admin can open', () => {
  const all = JSON.stringify([staffLinks('admin'), tabLinks(account('admin')), accountLinks(account('admin')),
    headerLinks(account('admin'), '/')])
  assert.doesNotMatch(all, /dashboard\/(orders|commerce|access|drive-sharing|settings)|revenue/i)
})

test('every link from the old menus can still be reached', () => {
  const staff = ['/dashboard', '/dashboard/analytics', '/dashboard/courses', '/dashboard/paths', '/dashboard/practice',
    '/dashboard/marking', '/dashboard/certificate-requests', '/dashboard/learners', '/dashboard/profile', '/']
  const owner = [...staff, '/dashboard/orders', '/dashboard/commerce', '/dashboard/settings', '/dashboard/access',
    '/dashboard/access?view=log', '/dashboard/drive-sharing']
  const learner = ['/dashboard', '/dashboard/learning', '/dashboard/practice', '/dashboard/progress',
    '/dashboard/certificates', '/dashboard/orders', '/dashboard/profile']
  for (const [role, wanted] of [['admin', staff], ['super_admin', owner]])
    for (const href of wanted) assert.ok(reach(staffLinks(role), accountLinks(account(role))).includes(href), role + ' reaches ' + href)
  for (const href of learner)
    assert.ok(reach(headerLinks(account('learner'), '/dashboard'), accountLinks(account('learner'))).includes(href), 'learner reaches ' + href)
})

test('every workspace page marks exactly one main link', () => {
  const pages = readdirSync('app/dashboard', { recursive: true }).map(file => file.replaceAll('\\', '/'))
    .filter(file => /(^|\/)page\.js$/.test(file))
    .map(file => ('/dashboard/' + file.replace(/\/?page\.js$/, '')).replace(/\/$/, '').replace(/\[\w+\]/g, 'x'))
  assert.ok(pages.length > 15)
  for (const [name, links] of [['admin', staffLinks('admin')], ['super_admin', staffLinks('super_admin')],
    ['learner', headerLinks(account('learner'), '/dashboard')]])
    for (const page of pages) assert.ok(activeLink(links, page), `${name}: ${page} has an active link`)
  const owner = page => activeLink(staffLinks('super_admin'), page).label
  assert.deepEqual(['/dashboard', '/dashboard/profile', '/dashboard/search', '/dashboard/courses/x', '/dashboard/paths', '/dashboard/practice',
    '/dashboard/marking', '/dashboard/analytics/learners/x', '/dashboard/orders/x', '/dashboard/commerce', '/dashboard/access', '/dashboard/drive-sharing'].map(owner),
  ['Overview', 'Overview', 'Overview', 'Courses', 'Courses', 'Courses', 'Learners', 'Analytics', 'Payments', 'Payments', 'Settings', 'Settings'])
  assert.equal(activeLink(headerLinks(null, '/'), '/privacy'), null, 'Home is not marked on unrelated public pages')
})

test('tab rows mark one tab and stay off create screens and editors', () => {
  const links = staffLinks('super_admin')
  const tabs = (path, query = '') => sectionTabs(links, path, new URLSearchParams(query))
  for (const link of links) for (const tab of link.tabs ?? []) {
    if (!tab.href) continue
    const [path, query] = tab.href.split('?')
    assert.deepEqual(tabs(path, query).tabs.filter(item => item.current).map(item => item.label), [tab.label])
  }
  assert.deepEqual(tabs('/dashboard/access', 'view=log&page=2').tabs.filter(item => item.current).map(item => item.label), ['Audit log'])
  for (const [path, query] of [['/dashboard/courses', 'view=create'], ['/dashboard/paths', 'path=x'], ['/dashboard/commerce', 'coupon=x'],
    ['/dashboard/courses/x'], ['/dashboard/orders/x'], ['/dashboard'], ['/dashboard/analytics']]) assert.equal(tabs(path, query), null)
})

// A stand-in for the database client: it answers each queue with a count and records what was asked.
function client(answers) {
  const asked = []
  const reply = (key, options) => {
    if (!options) return { data: [{ id: 'order-1' }], error: null }
    asked.push(key)
    const value = answers[key]
    if (value instanceof Error) throw value
    return value === 'error' ? { count: null, error: { code: 'XX000' } } : { count: value, error: null }
  }
  return { asked,
    rpc: async (name, _, options) => reply(name, options),
    from: table => {
      let key = table, options
      const query = {
        select: (_, value) => { options = value; return query },
        eq: () => query, limit: () => query,
        not: () => { if (table === 'course_orders') key = 'cancellations'; return query },
        is: () => query,
        then: (resolve, reject) => { try { resolve(reply(key, options)) } catch (error) { reject(error) } },
      }
      return query
    } }
}
const six = { course_orders: 3, cancellations: 2, staff_grading_queue: 4, course_quizzes: 6, certificate_requests: 1, drive_sharing_to_remove: 5 }

test('waiting work: the Super Admin sees six queues, an Admin is never asked about money or Drive', async () => {
  const owner = client(six)
  const all = await staffWaiting(owner, 'super_admin')
  assert.deepEqual(all.rows.map(row => [row.label, row.count]), [['Payments to approve', 3], ['Cancellation requests', 2],
    ['Written answers to mark', 4], ['Quiz results to release', 6], ['Certificate requests', 1], ['Drive access to remove', 5]])
  assert.equal(all.total, 21)
  assert.equal(all.rows[1].href, '/dashboard/orders?status=cancellation')

  const admin = client(six)
  const teaching = await staffWaiting(admin, 'admin')
  assert.deepEqual(admin.asked.sort(), ['certificate_requests', 'course_quizzes', 'staff_grading_queue'])
  assert.deepEqual(teaching.rows.map(row => row.key), ['answers', 'results', 'certificates'])
  assert.equal(teaching.total, 11)
})

test('waiting work: zero is hidden, and an unknown count is reported as a failure, never as zero', async () => {
  const none = await staffWaiting(client({ course_orders: 0, cancellations: 0, staff_grading_queue: 0, course_quizzes: 0, certificate_requests: 0, drive_sharing_to_remove: 0 }), 'super_admin')
  assert.deepEqual([none.rows, none.failed, none.total, none.unavailable], [[], [], 0, false])
  const partly = await staffWaiting(client({ ...six, course_orders: null, staff_grading_queue: 'error', drive_sharing_to_remove: Error('offline') }), 'super_admin')
  assert.deepEqual(partly.failed, ['Payments to approve', 'Written answers to mark', 'Drive access to remove'])
  assert.deepEqual([partly.total, partly.unavailable], [9, false])
  assert.equal((await staffWaiting(client({ staff_grading_queue: null, course_quizzes: null, certificate_requests: 'error' }), 'admin')).unavailable, true)
})

test('waiting work: a single cancellation request opens the same filter', async () => {
  const one = await staffWaiting(client({ ...six, cancellations: 1 }), 'super_admin')
  assert.equal(one.rows.find(row => row.key === 'cancellations').href, '/dashboard/orders?status=cancellation')
})

test('a certificate ID is read on its own or from a pasted link, and nothing else', () => {
  const id = '0a1b2c3d-1111-4222-8333-0123456789ab'
  for (const text of [id, '  ' + id.toUpperCase() + '\n', 'https://lms.example.org/certificates/' + id, 'lms.example.org/certificates/' + id + '?utm=x',
    'See https://lms.example.org/certificates/' + id + '/ please']) assert.equal(certificateId(text), id, text)
  for (const text of ['', '   ', null, undefined, 7, 'abc', id.slice(1), id + 'a', 'https://lms.example.org/courses/' + id,
    '/certificates/' + id + '0', 'x'.repeat(10000), id + ' '.repeat(10000) + 'x']) assert.equal(certificateId(text), null)
})

test('page descriptions are one line and end at a word', () => {
  assert.equal(shortDescription('Two\n  lines'), 'Two lines')
  for (const text of ['', '  ', null, undefined]) assert.equal(shortDescription(text), undefined)
  const long = shortDescription('word '.repeat(80))
  assert.ok(long.length <= 155 && long.endsWith('word…'))
  assert.ok(shortDescription('x'.repeat(400)).length <= 155)
})
