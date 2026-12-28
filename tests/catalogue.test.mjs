import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { applyLearningMigrations } from './helpers/learning-schema.mjs'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'
import { once } from 'node:events'
import { createServer } from 'node:http'

const publishableKey = 'sb_publishable_local_fixture'
let passwordRequests = 0
const recoveryRequests = []
let orderAudit = null
let financeAudit = null
const fixtureCourse = '00000000-0000-4000-8000-000000000006'
const fixtureOrder = '00000000-0000-4000-8000-000000000042'
const fixturePerson = '00000000-0000-4000-8000-000000000043'
const fixtureSpecialCourse = '00000000-0000-4000-8000-000000000007'
const fixtureLesson = '00000000-0000-4000-8000-000000000008'
const fixtureVerified = '2026-12-09T19:30:00Z'
const checkoutOrders = {
  open: fixtureOrder,
  expired: '00000000-0000-4000-8000-000000000044',
  cancelRequested: '00000000-0000-4000-8000-000000000045',
  paid: '00000000-0000-4000-8000-000000000046',
  special: '00000000-0000-4000-8000-000000000047',
  date: '00000000-0000-4000-8000-000000000048',
  batch: '00000000-0000-4000-8000-000000000049',
}
const fixtureCredits = [
  { id: 'bank-original', kind: 'payment', reference: 'FIXTURE-123', amount_paise: 500000, occurred_on: '2026-12-09', recorded_at: fixtureVerified, funds_access: true },
  { id: 'bank-duplicate', kind: 'payment', reference: 'FIXTURE-DUP', amount_paise: 500000, occurred_on: '2026-12-10', recorded_at: '2026-12-10T03:00:00Z' },
  { id: 'bank-refund', kind: 'refund', reference: 'FIXTURE-RETURN', amount_paise: 500000, occurred_on: '2026-12-10', recorded_at: '2026-12-10T04:00:00Z', refund_of: 'bank-duplicate' },
]
const fixtureSpecial = { id: fixtureLesson, title: 'Private fixture session', is_special: true, locked: true,
  special_price_paise: 500000, special_access_days: 30, course_expires_at: '2026-12-12T04:00:00Z' }
const fixtureAccounts = [
  { role: 'admin', name: 'admin' }, { role: 'super_admin', name: 'super_admin' }, { role: 'learner', name: 'learner' },
  { role: 'learner', name: 'new-google', terms_required: true },
  { role: 'learner', name: 'inactive-google', deactivated_at: fixtureVerified },
]
const fixtureSessions = new Map()
for (const [index, account] of fixtureAccounts.entries()) {
  const id = `00000000-0000-4000-8000-00000000005${index}`
  const user = { id, email: `${account.name}@example.invalid`, aud: 'authenticated', user_metadata: {} }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const expires_at = Math.floor(Date.now() / 1000) + 3600
  const access_token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ email: user.email, user_metadata: user.user_metadata, sub: id, exp: expires_at })}.Zml4dHVyZQ`
  const cookie = `sb-127-auth-token=base64-${encode({ user, access_token, expires_at, refresh_token: 'fixture' })}`
  fixtureSessions.set(access_token, { ...account, user, cookie })
}

function authenticatedFixture({ pathname, searchParams }, session, args) {
  const { role, user, deactivated_at = null, terms_required = false } = session
  const finance = role === 'super_admin'
  switch (pathname) {
    case '/auth/v1/user': return user
    case '/rest/v1/profiles': return { role, deactivated_at, terms_required }
    case '/rest/v1/rpc/accept_account_policies':
      if (deactivated_at) return false
      session.terms_required = false
      return true
    case '/rest/v1/rpc/workspace_people': return [{ id: fixturePerson, full_name: 'Pilot Learner', email: 'learner@example.invalid' }]
    case '/rest/v1/rpc/staff_people': return finance ? [{ id: user.id, full_name: 'Bank Reviewer' }] : []
    case '/rest/v1/courses': {
      const special = searchParams.get('id') === `eq.${fixtureSpecialCourse}`
      return [{ id: special ? fixtureSpecialCourse : fixtureCourse, title: 'Fixture course', price_paise: 500000, default_access_days: 60 }]
    }
    case '/rest/v1/rpc/has_course_access': return args?.course === fixtureSpecialCourse
    case '/rest/v1/rpc/learner_lesson_outline': return [fixtureSpecial]
    case '/rest/v1/rpc/can_take_quiz': return false
    case '/rest/v1/lesson_progress':
    case '/rest/v1/course_enrolments': return []
    case '/rest/v1/course_orders': {
      const id = searchParams.get('id')?.slice(3)
      if (orderAudit && role === 'learner' && (!id || id === orderAudit.id)) {
        const columns = searchParams.get('select').replace(/\([^)]*\)/g, '').split(',')
        const projected = Object.fromEntries(Object.entries(orderAudit).filter(([name]) => columns.includes(name)))
        return id ? projected : [projected]
      }
      if (!Object.values(checkoutOrders).includes(id) || (role !== 'learner' && !finance)) return []
      const learner = [...fixtureSessions.values()].find(session => session.role === 'learner').user
      const paid = id === checkoutOrders.paid
      const special = id === checkoutOrders.special
      return { id, learner_id: learner.id, course_id: special ? fixtureSpecialCourse : fixtureCourse,
        item_title: special ? fixtureSpecial.title : 'Fixture course', lesson_id: special ? fixtureLesson : null,
        status: paid ? 'approved' : 'pending', amount_paise: 500000, tax_paise: 0,
        received_paise: paid ? 1000000 : null, refunded_paise: paid ? 500000 : 0,
        courses: { title: 'Fixture course', ...(
          id === checkoutOrders.date || special ? { access_mode: 'date', access_until: '2030-12-09T19:30:00Z', default_access_days: 365 }
            : id === checkoutOrders.batch ? { access_mode: 'batch_end', access_after_end_days: 3, default_access_days: 365 }
              : { access_mode: 'days', default_access_days: 60 }) },
        placed_at: '2026-12-09T03:00:00Z', payment_due_at: new Date(Date.now() + (id === checkoutOrders.expired ? -1 : 1) * 3600000).toISOString(),
        paid_at: paid ? fixtureVerified : null,
        cancellation_requested_at: id === checkoutOrders.cancelRequested ? '2026-12-09T03:30:00Z' : null }
    }
    case '/rest/v1/bank_payment_events': return finance && searchParams.get('order_id') === `eq.${checkoutOrders.paid}` ? fixtureCredits : []
    case '/rest/v1/rpc/order_payment_activity': return fixtureCredits.map(({ id, kind, amount_paise, occurred_on, recorded_at }) => ({ id, kind, amount_paise, occurred_on, recorded_at }))
    case '/rest/v1/staff_audit_log': return []
    case '/rest/v1/rpc/finance_checkout_orders': return finance && financeAudit ? [financeAudit] : finance ? [{ id: fixtureOrder, course_title: 'Fixture course', status: 'paid',
      learner_name: 'Pilot Learner', learner_email: 'learner@example.invalid', amount_paise: 500000,
      refunded_paise: 0, placed_at: '2026-12-09T03:00:00Z' }] : []
    case '/rest/v1/rpc/finance_checkout_summary': return finance ? { gross: 1000000, refunds: 500000, successful: 1,
      pending: 0, failed: 0, cancelled: 0, courses: [], days: [] } : null
    case '/rest/v1/rpc/finance_checkout_ledger': return finance ? fixtureCredits.map(credit => ({ ...credit, order_id: checkoutOrders.paid, course_id: fixtureCourse,
      course_title: 'Fixture course', learner_id: fixturePerson, learner_name: 'Pilot Learner', learner_email: 'learner@example.invalid',
      bank_reference: credit.reference, recorded_by: user.id, refund_of_reference: credit.refund_of ? 'FIXTURE-DUP' : null,
      item_title: 'Fixture special lesson', lesson_id: fixturePerson })) : []
    default: return undefined
  }
}

let response
let request
let courseRequest
const api = createServer(async (incoming, outgoing) => {
  if (incoming.url.startsWith('/rest/v1/platform_settings')) {
    outgoing.writeHead(200, { 'Content-Type': 'application/json' })
    return outgoing.end(JSON.stringify({ short_name: 'Studio', product_name: 'Lessons', hero_eyebrow: 'Welcome to Studio',
      support_email: 'help@example.invalid', support_phone: '+91 98765 43210',
      hero_headline: 'Learn from the team', hero_highlight: 'the team', card_1_title: 'Join a workshop' }))
  }
  request = { url: incoming.url, key: incoming.headers.apikey }
  if (incoming.url.startsWith('/auth/v1/recover')) {
    let body = ''
    for await (const chunk of incoming) body += chunk
    recoveryRequests.push({ email: JSON.parse(body).email, redirect: new URL(incoming.url, googleCallbackOrigin).searchParams.get('redirect_to') })
    outgoing.writeHead(200, { 'Content-Type': 'application/json' })
    return outgoing.end('{}')
  }
  if (incoming.url?.startsWith('/rest/v1/courses')) courseRequest = request
  if (incoming.url === '/auth/v1/token?grant_type=pkce') {
    let body = ''
    for await (const chunk of incoming) body += chunk
    const grant = JSON.parse(body)
    const fixture = [...fixtureSessions.entries()].find(([, session]) => `${session.name}-google-code` === grant.auth_code)
    if (!fixture || !grant.code_verifier) {
      outgoing.writeHead(400, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify({ error_code: 'invalid_grant', msg: 'Invalid code or verifier' }))
      return
    }
    const [access_token, { user }] = fixture
    outgoing.writeHead(200, { 'Content-Type': 'application/json' })
    outgoing.end(JSON.stringify({ access_token, user, token_type: 'bearer', expires_in: 3600, refresh_token: 'fixture-refresh' }))
    return
  }
  if (incoming.url === '/auth/v1/logout?scope=local') {
    outgoing.writeHead(204).end()
    return
  }
  if (incoming.url === '/auth/v1/token?grant_type=password') {
    passwordRequests += 1
    let body = ''
    for await (const chunk of incoming) body += chunk
    const data = JSON.parse(body)
    const token = data.gotrue_meta_security?.captcha_token
    const captchaAccepted = data.email === 'no-captcha-fixture@example.invalid' ? !token : token === 'fixture-verified'
    if (!captchaAccepted) {
      outgoing.writeHead(400, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify({ error_code: 'captcha_failed', msg: 'Invalid security check' }))
      return
    }
    if (data.password === 'fixture-correct-password') {
      const [access_token, { user }] = [...fixtureSessions.entries()][0]
      outgoing.writeHead(200, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify({ access_token, user, token_type: 'bearer', expires_in: 3600, refresh_token: 'fixture-refresh' }))
      return
    }
    outgoing.writeHead(400, { 'Content-Type': 'application/json' })
    outgoing.end(JSON.stringify({ error_code: 'invalid_credentials', msg: 'Invalid login credentials' }))
    return
  }
  if (incoming.url?.startsWith('/rest/v1/rpc/public_course_outline')) {
    outgoing.writeHead(200, { 'Content-Type': 'application/json' })
    outgoing.end(JSON.stringify([{ title: 'Public lesson outline', module_title: 'Basics', position: 1 }]))
    return
  }
  const session = fixtureSessions.get(incoming.headers.authorization?.replace(/^Bearer /, ''))
  if (session) {
    let body = ''
    for await (const chunk of incoming) body += chunk
    const data = authenticatedFixture(new URL(incoming.url, 'http://127.0.0.1'), session, body ? JSON.parse(body) : null)
    outgoing.writeHead(data === undefined ? 404 : 200, { 'Content-Type': 'application/json' })
    outgoing.end(JSON.stringify(data ?? null))
    return
  }
  if (response.hang) return
  outgoing.writeHead(response.status, { 'Content-Type': 'application/json' })
  outgoing.end(JSON.stringify(response.body))
})
const apps = []
let configured
let setup
let demo
const googleCallbackOrigin = 'http://127.0.0.1:8988'

const startApp = env => startNextFixture(env, apps)

before(async () => {
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const apiUrl = `http://127.0.0.1:${api.address().port}`
  configured = await startApp({ SUPABASE_URL: apiUrl, SUPABASE_PUBLISHABLE_KEY: publishableKey,
    AUTH_CAPTCHA: 'turnstile', TURNSTILE_SITE_KEY: 'fixture-site-key', WORXANA_DEMO_MODE: '0',
    UPI_PAYEE_VPA: 'vyapar.176686389336@hdfcbank', AUTH_GOOGLE: 'on', AUTH_RESET_EMAIL: undefined, APP_URL: googleCallbackOrigin })
  setup = await startApp({ SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: publishableKey, WORXANA_DEMO_MODE: '0', AUTH_GOOGLE: 'off' })
})

after(async () => {
  await stopNextFixtures(apps)
  api.closeAllConnections()
  await new Promise(resolve => api.close(resolve))
})

async function html(url = configured) {
  const page = await fetch(url, { signal: AbortSignal.timeout(10000) })
  assert.equal(page.status, 200)
  return page.text()
}

test('missing connection settings display a setup notice', async () => {
  assert.match(await html(setup + '/catalogue'), /course catalogue is awaiting setup/)
})

test('the public site uses the Worxana wordmark and serves only the current policy pages', async () => {
  for (const path of ['/', '/account', '/terms', '/privacy', '/contact']) {
    const page = await html(setup + path)
    assert.match(page, /<span>Worxana<span class="brand-product">Learning Centre<\/span>/)
    assert.doesNotMatch(page, /href="\/refunds\/?"/)
  }
  assert.equal((await fetch(setup + '/refunds')).status, 404)
})

test('Home, feature cards and the header use the public platform row', async () => {
  response = { status: 200, body: [] }
  const page = await html(configured + '/')
  assert.match(page, /aria-label="Studio Lessons home"/)
  assert.match(page, /Welcome to Studio/)
  assert.match(page, /Learn from.*<span>the team<\/span>/)
  assert.match(page, /Join a workshop/)
})

test('responses include frame, MIME type and referrer protections', async () => {
  const response = await fetch(setup)
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
})

test('catalogue requests only public fields and published status, and renders text safely', async () => {
  response = { status: 200, body: [
    { id: 'a', title: 'ServiceNow ⚙', summary: '<script>fixture()</script>', category: 'Platform', level: 'Beginner',
      duration_minutes: 480, price_paise: 999900, tax_basis_points: 0, free_enrolment: false },
    { id: 'b', title: 'Workflow Basics', summary: '', duration_minutes: 90, free_enrolment: true },
  ] }
  const page = await html(configured + '/catalogue')
  assert.match(page, /ServiceNow ⚙/)
  assert.match(page, /Workflow Basics/)
  assert.match(page, /₹9,999<\/strong>/)
  assert.match(page, /8 hours/)
  assert.match(page, /Free<\/strong>/)
  assert.match(page, /1 h 30 min/)
  assert.match(page, /&lt;script&gt;fixture\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(page, /<script>fixture\(\)<\/script>/)
  const url = new URL(request.url, 'http://127.0.0.1')
  assert.equal(url.pathname, '/rest/v1/courses')
  // Card details are the same public fields the course page already shows to signed-out visitors.
  assert.equal(url.searchParams.get('select'), 'id,title,summary,category,level,duration_minutes,price_paise,tax_basis_points,free_enrolment,thumbnail_url')
  assert.equal(url.searchParams.get('status'), 'eq.published')
  assert.equal(url.searchParams.get('order'), 'title.asc,id.asc')
  assert.equal(request.key, publishableKey)
  const homepage = await html(configured + '/')
  assert.match(homepage, /ServiceNow ⚙/)
  assert.match(homepage, /Browse courses/)
  assert.doesNotMatch(homepage, /The catalogue is temporarily unavailable/)
})

test('an empty successful response displays the empty catalogue', async () => {
  response = { status: 200, body: [] }
  assert.match(await html(configured + '/catalogue'), /Courses will appear here as they are published/)
})

test('API errors and unexpected successful payloads display the error message', async () => {
  for (const fixture of [
    { status: 503, body: { message: 'private fixture database error' } },
    { status: 200, body: { message: 'private fixture database error' } },
  ]) {
    response = fixture
    const page = await html(configured + '/catalogue')
    assert.match(page, /catalogue is temporarily unavailable/)
    assert.doesNotMatch(page, /private fixture database error/)
  }
})

test('a stalled API request times out and displays the error message', async () => {
  response = { hang: true }
  assert.match(await html(configured + '/catalogue'), /catalogue is temporarily unavailable/)
})

test('account forms distinguish sign-in, registration, and recovery', async () => {
  const login = await html(`${configured}/account?mode=constructor`)
  assert.match(login, /<h1[^>]*>Sign in<\/h1>/)
  assert.match(login, /autoComplete="current-password"/i)
  const signup = await html(`${configured}/account?mode=signup`)
  assert.match(signup, /Create account/)
  assert.match(signup, /autoComplete="new-password"/i)
  const forgot = await html(`${configured}/account?mode=forgot`)
  assert.doesNotMatch(forgot.split('<main')[1].split('</main>')[0], /name="password"/)
})

async function accountForm(origin, { path = '/account', cookie, button } = {}) {
  const response = await fetch(`${origin}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' })
  assert.equal(response.status, 200)
  const forms = (await response.text()).match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? []
  const form = button ? forms.find(item => item.includes(`>${button}</button>`)) : forms[0]
  assert.ok(form)
  const decode = value => value.replace(/&(?:amp|quot|#x27|lt|gt);/g, match => ({
    '&amp;': '&', '&quot;': '"', '&#x27;': "'", '&lt;': '<', '&gt;': '>',
  }[match]))
  const body = new FormData()
  for (const match of form.matchAll(/<input\b[^>]*>/g)) {
    const name = match[0].match(/\bname="(\$ACTION_[^"]+)"/)?.[1]
    if (name) body.set(name, decode(match[0].match(/\bvalue="([^"]*)"/)?.[1] ?? ''))
  }
  assert.ok([...body.keys()].length > 0)
  return body
}

test('forgot password defaults to platform support and never promises a reset email', async () => {
  const view = async status => (await html(configured + '/account?mode=forgot&status=' + status))
    .split('<main')[1].split('</main>')[0]
  const page = await view('recovery-sent')
  assert.match(page.replaceAll('<!-- -->', ''), /Contact Studio support/)
  assert.match(page, /href="mailto:help@example.invalid">help@example.invalid/)
  assert.match(page, /href="tel:\+919876543210">\+91 98765 43210/)
  assert.match(page, /private reset link on WhatsApp/)
  assert.match(page, /Back to sign in/)
  assert.doesNotMatch(page, /<form|Send reset link|a reset link will arrive shortly/)
  assert.match(await view('link-error'), /invalid or has expired/)
})

test('only AUTH_RESET_EMAIL=on sends recovery requests, including when an old form is submitted', async () => {
  const origin = await startApp({
    SUPABASE_URL: 'http://127.0.0.1:' + api.address().port, SUPABASE_PUBLISHABLE_KEY: publishableKey,
    AUTH_CAPTCHA: 'off', AUTH_RESET_EMAIL: 'on', APP_URL: googleCallbackOrigin,
  })
  const path = '/account?mode=forgot&next=%2Fdashboard'
  const body = await accountForm(origin, { path, button: 'Send reset link' })
  body.set('email', 'learner@example.invalid')
  const submit = host => fetch(host + path, { method: 'POST', body, redirect: 'manual', headers: { Origin: host } })
  const stale = await submit(configured)
  assert.equal(stale.status, 303)
  assert.equal(new URL(stale.headers.get('location'), configured).search, '?mode=forgot&next=%2Fdashboard')
  assert.deepEqual(recoveryRequests, [])

  const sent = await submit(origin)
  assert.equal(sent.status, 200)
  assert.match(await sent.text(), /a reset link will arrive shortly/)
  assert.deepEqual(recoveryRequests, [{ email: 'learner@example.invalid', redirect: googleCallbackOrigin + '/auth/callback?flow=recovery' }])
})

test('invalid challenges and wrong passwords do not lock an account or a shared network', async () => {
  const body = await accountForm(configured)
  body.set('email', 'login-fixture@example.invalid')
  body.set('password', 'fixture-wrong-password')
  const signIn = async (expected, success = false) => {
    const result = await fetch(`${configured}/account`, { method: 'POST', body, redirect: 'manual', headers: { Origin: configured } })
    if (success) {
      assert.equal(result.status, 303)
      assert.match(result.headers.get('location'), expected)
      return
    }
    assert.equal(result.status, 200)
    const markup = await result.text()
    assert.match(markup, expected)
    return markup
  }
  await signIn(/Complete the security check and try again./)
  assert.equal(passwordRequests, 0)
  body.set('cf-turnstile-response', 'fixture-invalid')
  const previous = await signIn(/Complete the security check and try again./)
  assert.notEqual(await signIn(/Complete the security check and try again./), previous)
  body.set('cf-turnstile-response', 'fixture-verified')
  for (let attempt = 0; attempt < 6; attempt++) await signIn(/Sign-in failed./)
  body.set('password', 'fixture-correct-password')
  for (let attempt = 0; attempt < 35; attempt++) await signIn(/\/dashboard$/, true)
  assert.equal(passwordRequests, 43)
})

test('explicit no-CAPTCHA mode signs in without forwarding a challenge token', async () => {
  const origin = await startApp({
    SUPABASE_URL: `http://127.0.0.1:${api.address().port}`,
    SUPABASE_PUBLISHABLE_KEY: publishableKey,
    AUTH_CAPTCHA: 'off',
    TURNSTILE_SITE_KEY: 'old-key-must-be-ignored',
  })
  assert.doesNotMatch(await html(`${origin}/account`), /challenges.cloudflare.com/)
  const body = await accountForm(origin)
  body.set('email', 'no-captcha-fixture@example.invalid')
  body.set('password', 'fixture-correct-password')
  body.set('cf-turnstile-response', 'stale-token-must-be-ignored')
  const result = await fetch(`${origin}/account`, { method: 'POST', body, redirect: 'manual', headers: { Origin: origin } })
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('location'), '/dashboard')
})

test('Google sign-in uses the server-chosen callback and a PKCE cookie', async () => {
  assert.doesNotMatch(await html(`${setup}/account`), /Continue with Google/)
  assert.match(await html(`${configured}/account?mode=signup`), /Continue with Google/)
  const recovery = await html(`${configured}/account?mode=forgot`)
  assert.doesNotMatch(recovery.split('<main')[1].split('</main>')[0], /Continue with Google/)
  const body = await accountForm(configured, { button: 'Continue with Google' })
  body.set('next', 'https://example.invalid/elsewhere')
  const response = await fetch(`${configured}/account`, { method: 'POST', body, redirect: 'manual', headers: { Origin: configured } })
  assert.equal(response.status, 303)
  const auth = new URL(response.headers.get('location'))
  assert.equal(auth.origin, `http://127.0.0.1:${api.address().port}`)
  assert.equal(auth.pathname, '/auth/v1/authorize')
  assert.equal(auth.searchParams.get('provider'), 'google')
  assert.equal(auth.searchParams.get('redirect_to'), `${googleCallbackOrigin}/auth/callback?flow=google`)
  assert.equal(auth.searchParams.get('code_challenge_method'), 's256')
  assert.match(response.headers.getSetCookie().join('\n'), /sb-127-auth-token-code-verifier=.*HttpOnly/i)
})

test('Google callbacks route existing, new and deactivated learners correctly', async () => {
  const begin = async (path = '/account') => {
    const body = await accountForm(configured, { path, button: 'Continue with Google' })
    const response = await fetch(`${configured}/account`, { method: 'POST', body, redirect: 'manual', headers: { Origin: configured } })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  }
  const finish = async (code, cookie = '') => {
    const response = await fetch(`${configured}/auth/callback?flow=google&code=${code}&next=https://example.invalid`, {
      headers: { Cookie: cookie }, redirect: 'manual',
    })
    assert.equal(response.status, 307)
    return response
  }
  const landing = async (code, cookie) => (await finish(code, cookie)).headers.get('location')
  assert.equal(await landing('learner-google-code'), `${googleCallbackOrigin}/account?status=google-error`)
  assert.equal(await landing('learner-google-code', await begin()), `${googleCallbackOrigin}/dashboard`)
  const orderPath = '/dashboard/orders/' + fixtureOrder
  assert.equal(await landing('learner-google-code', await begin('/account?next=' + encodeURIComponent(orderPath))), googleCallbackOrigin + orderPath)
  assert.equal(await landing('inactive-google-google-code', await begin()), `${googleCallbackOrigin}/account?status=inactive`)
  const first = await finish('new-google-google-code', await begin())
  assert.equal(first.headers.get('location'), `${googleCallbackOrigin}/account?mode=terms`)
  const cookies = first.headers.getSetCookie().filter(value => !value.startsWith('sb-127-auth-token-code-verifier'))
  const cookie = cookies.map(value => value.split(';', 1)[0]).join('; ')
  const before = await fetch(`${configured}/dashboard`, { headers: { Cookie: cookie }, redirect: 'manual' })
  assert.equal(before.headers.get('location'), '/account?mode=terms&next=%2Fdashboard')
  const body = await accountForm(configured, { path: '/account?mode=terms', cookie, button: 'Accept and continue' })
  const accept = () => fetch(`${configured}/account?mode=terms`, { method: 'POST', body,
    headers: { Origin: configured, Cookie: cookie }, redirect: 'manual' })
  assert.match(await (await accept()).text(), /Accept the Terms and Privacy Policy to continue/)
  body.set('acceptPolicies', 'on')
  assert.equal((await accept()).headers.get('location'), '/dashboard')
})

test('a visitor without a session is redirected away from the dashboard', async () => {
  const page = await fetch(`${configured}/dashboard`, { redirect: 'manual' })
  assert.equal(page.status, 307)
  assert.equal(new URL(page.headers.get('location'), configured).pathname, '/account')
})

test('an incomplete recovery callback returns to the local recovery page', async () => {
  const target = new URL('/auth/callback?flow=recovery&next=https://example.com', configured)
  const page = await fetch(target, { redirect: 'manual' })
  assert.equal(page.status, 307)
  const location = new URL(page.headers.get('location'), configured)
  assert.equal(location.pathname, '/account')
  assert.equal(location.searchParams.get('mode'), 'forgot')
  assert.equal(location.searchParams.get('status'), 'link-error')
  assert.notEqual(location.hostname, 'example.com')
})

test('a public course page shows its summary and asks the visitor to sign in', async () => {
  const id = '00000000-0000-4000-8000-000000000006'
  response = { status: 200, body: [{ id, title: 'Pilot course', summary: 'Course introduction' }] }
  const page = await html(`${configured}/courses/${id}`)
  assert.match(page, /Pilot course/)
  assert.match(page, /Course introduction/)
  assert.match(page, /Public lesson outline/)
  assert.match(page, /to open your lessons/)
  const query = new URL(courseRequest.url, 'http://127.0.0.1')
  assert.equal(query.searchParams.get('status'), 'eq.published')
})

test('a guest cannot open a lesson or request a PDF download', async () => {
  const path = '/courses/00000000-0000-4000-8000-000000000006/lessons/00000000-0000-4000-8000-000000000008'
  for (const location of [path, `${path}/handout`, '/dashboard/courses', '/dashboard/profile']) {
    const page = await fetch(`${configured}${location}`, { redirect: 'manual' })
    assert.equal(page.status, 307)
    assert.equal(new URL(page.headers.get('location'), configured).pathname, '/account')
  }
})

test('staff can see the learner directory and only Super Admin can view finance or export', async () => {
  const [admin, owner] = [...fixtureSessions.values()]
  const get = (path, session) => fetch(`${configured}${path}`, { headers: { Cookie: session.cookie }, redirect: 'manual' })
  const directory = await get('/dashboard/learners', admin)
  assert.equal(directory.status, 200)
  assert.match(await directory.text(), /Pilot Learner/)
  assert.equal((await get('/dashboard/orders', admin)).status, 404)
  assert.equal((await get('/dashboard/orders/export', admin)).status, 404)
  const finance = await get('/dashboard/orders?candidate=learner', owner)
  assert.equal(finance.status, 200)
  assert.match(await finance.text(), /learner@example\.invalid/)
  const exportResponse = await get('/dashboard/orders/export?candidate=learner', owner)
  assert.equal(exportResponse.status, 200)
  const csv = await exportResponse.text()
  assert.match(csv, /course_title,learner_id,learner_name,learner_email/)
  assert.match(csv, /"Fixture course","[^"]+","Pilot Learner","learner@example\.invalid"/)
  assert.match(csv, /amount_inr,occurred_on,recorded_at,recorded_by_name,recorded_by/)
  assert.match(csv, /"5000\.00",.*"Bank Reviewer"/)
  assert.match(csv, /"2026-12-10T01:00:00\.000\+05:30"/)
  assert.match(csv, /"Special lesson","Fixture special lesson"/)
  assert.match(csv, /"refund","FIXTURE-RETURN","5000\.00"[^\n]*"FIXTURE-DUP"/)
})

test('the approved QR and exact order total appear only on the learner’s payable order', async () => {
  const [ , owner, learner] = [...fixtureSessions.values()]
  const url = id => `${configured}/dashboard/orders/${id}`
  const order = async (id, session) => {
    const page = await fetch(url(id), { headers: { Cookie: session.cookie } })
    assert.equal(page.status, 200)
    return page.text()
  }
  const qr = '/payments/worxana-hdfc-qr.jpg'
  const payable = await order(checkoutOrders.open, learner)
  assert.match(payable, /HDFC payment QR for Worxana Technologies LLP/)
  assert.match(payable, /Pay <!-- -->₹5,000\.00<!-- --> by UPI/)
  assert.match(payable, /transaction reference \(UTR\)/)
  assert.ok(payable.includes(qr))
  const image = await fetch(`${configured}${qr}`)
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/jpeg')
  for (const id of [checkoutOrders.expired, checkoutOrders.cancelRequested, checkoutOrders.paid]) {
    assert.ok(!(await order(id, learner)).includes(qr))
  }
  assert.ok(!(await order(checkoutOrders.open, owner)).includes(qr))
  assert.equal((await fetch(url(checkoutOrders.open), { redirect: 'manual' })).status, 307)
})

test('course and special lesson checkout show their access terms before payment', async () => {
  const learner = [...fixtureSessions.values()].find(({ role }) => role === 'learner')
  const get = path => fetch(configured + path, { headers: { Cookie: learner.cookie } })
  for (const [order, summary] of [[checkoutOrders.date, 'Access until 10 December 2030'],
    [checkoutOrders.batch, 'Access until 3 days after your batch ends']]) {
    const page = await get('/dashboard/orders/' + order)
    assert.equal(page.status, 200)
    const text = (await page.text()).replaceAll('<!-- -->', '')
    assert.ok(text.includes(summary))
    assert.doesNotMatch(text, /365 days of access from approval/)
  }
  for (const path of ['/courses/' + fixtureCourse, '/dashboard/orders/' + checkoutOrders.open]) {
    const page = await get(path)
    assert.equal(page.status, 200)
    assert.match((await page.text()).replaceAll('<!-- -->', ''), /60 days of access from approval/)
  }
  for (const path of ['/courses/' + fixtureSpecialCourse, '/dashboard/orders/' + checkoutOrders.special]) {
    const page = await get(path)
    assert.equal(page.status, 200)
    const text = (await page.text()).replaceAll('<!-- -->', '')
    assert.match(text, /Up to 30 days of access from approval/)
    assert.ok(text.includes(fixtureSpecial.course_expires_at) && text.includes('if that comes first'))
    assert.match(text, /₹5,000\.00/)
  }
})

test('paid order, printable receipt, finance totals and CSV report the same bank movements in IST', async () => {
  const [, owner, learner] = [...fixtureSessions.values()]
  const path = '/dashboard/orders/' + checkoutOrders.paid
  const get = (route, session) => fetch(configured + route, { headers: { Cookie: session.cookie } })
  for (const [route, session] of [[path, owner], [path + '/receipt', learner]]) {
    const page = await get(route, session)
    assert.equal(page.status, 200)
    const text = (await page.text()).replace(/<[^>]*>/g, '')
    assert.match(text, /amount received ₹10,000\.00/i)
    assert.match(text, /Refunded ₹5,000\.00 · Net received ₹5,000\.00/)
    assert.match(text, /First payment verified on 10 December 2026/)
    assert.match(text, /Bank statement date 9 December 2026/)
  }
  const download = await get(path + '/receipt/pdf', learner)
  assert.equal(download.status, 200)
  assert.match(download.headers.get('content-type'), /^application\/pdf/)
  assert.match(download.headers.get('cache-control'), /no-store/)
  assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  const guest = await fetch(configured + path + '/receipt/pdf', { redirect: 'manual' })
  assert.ok([302, 303, 307, 308].includes(guest.status))
  const invoice = await get(path + '/invoice', learner)
  assert.equal(invoice.status, 200)
  assert.match(invoice.headers.get('content-type'), /^application\/pdf/)
  assert.equal(Buffer.from(await invoice.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  const guestInvoice = await fetch(configured + path + '/invoice', { redirect: 'manual' })
  assert.notEqual(guestInvoice.status, 200)
  const unpaidInvoice = await get('/dashboard/orders/' + checkoutOrders.open + '/invoice', learner)
  assert.equal(unpaidInvoice.status, 404)
  const finance = await get('/dashboard/orders', owner)
  assert.equal(finance.status, 200)
  const summary = (await finance.text()).replace(/<[^>]*>/g, '')
  assert.match(summary, /Gross collections₹10,000\.00/)
  assert.match(summary, /Refunds₹5,000\.00/)
  assert.match(summary, /Net collections₹5,000\.00/)
  const exported = await get('/dashboard/orders/export', owner)
  const csv = await exported.text()
  assert.match(csv, /"payment","FIXTURE-DUP","5000\.00"/)
  assert.match(csv, /"refund","FIXTURE-RETURN","5000\.00","2026-12-10"[^\n]*"FIXTURE-DUP"/)
})

test('the quiz clock returns a fresh server time without caching', async () => {
  async function sampleClock() {
    const before = Date.now()
    const response = await fetch(configured + '/api/quiz-clock')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { now } = await response.json()
    const after = Date.now()
    // Separate processes can observe slightly different system clock precision.
    assert.ok(Number.isSafeInteger(now) && now >= before - 250 && now <= after + 250,
      `server=${now}, before=${before}, after=${after}`)
    return now
  }
  const first = await sampleClock()
  await new Promise(resolve => setTimeout(resolve, 100))
  const second = await sampleClock()
  assert.ok(second >= first + 50, `clock did not advance: first=${first}, second=${second}`)
})

test('demo routes and sample courses are available only in a demo environment', async () => {
  const settings = { WORXANA_DEMO_MODE: '1', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' }
  demo = await startApp({ ...settings, VERCEL_ENV: '' })
  const production = await Promise.all([
    startApp({ ...settings, VERCEL_ENV: 'production' }),
    startApp({ ...settings, VERCEL_ENV: '', WORXANA_HOSTED: '1' }),
  ])
  const landing = await html(demo + '/catalogue')
  assert.match(landing, /<h1[^>]*>Courses<\/h1>/)
  assert.match(landing, /6<!-- --> <!-- -->courses/)
  const course = await html(`${demo}/demo/platform-essentials`)
  assert.match(course, /Course outline/)
  assert.match(course, /Try a knowledge check/)
  const learner = await html(`${demo}/demo/roles/learner`)
  assert.match(learner, /My learning/)
  assert.doesNotMatch(learner, /Bank ledger/)
  const admin = await html(`${demo}/demo/roles/admin`)
  assert.match(admin, /Course administration/)
  assert.match(admin, /Publish demo course/)
  assert.doesNotMatch(admin, /Bank ledger/)
  const controller = await html(`${demo}/demo/roles/super-admin`)
  assert.match(controller, /Payments and approvals/)
  assert.match(controller, /Bank ledger/)
  assert.match(controller, /Approve demo access/)
  for (const origin of production) {
    const publicLanding = await html(origin)
    assert.doesNotMatch(publicLanding, /ServiceNow Platform Essentials/)
    for (const path of ['/demo/platform-essentials', '/demo/roles', '/demo/roles/super-admin', '/demo/quiz', '/demo/materials/navigation']) {
      const response = await fetch(new URL(path, origin), { redirect: 'manual' })
      assert.equal(response.status, 404)
    }
    const callback = await fetch(new URL('/auth/callback', origin), { redirect: 'manual' })
    assert.equal(callback.status, 503, 'Hosted auth must use a configured HTTPS origin')
  }
})

test('Audit B: learners see a verified underpayment and the remaining balance on both order pages', async () => {
  const [, owner, learner] = [...fixtureSessions.values()]
  const db = new PGlite()
  const asAccount = async (account, action) => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [account.user.id])
    await db.exec('set role authenticated')
    try { return await action() } finally { await db.exec('reset role') }
  }
  const credit = (order, amount, reference) => asAccount(owner, () => db.query(
    "select public.record_dated_bank_event($1,'payment',$2,$3,'Audit fixture verified credit',(now() at time zone 'Asia/Kolkata')::date,null)",
    [order, amount, reference]
  ))
  const readPage = async path => {
    const page = await fetch(configured + path, { headers: { Cookie: learner.cookie }, signal: AbortSignal.timeout(10000) })
    assert.equal(page.status, 200)
    return (await page.text()).replaceAll('<!-- -->', '')
  }
  const snapshot = async (order, readOrder) => {
    orderAudit = { ...(await readOrder()), courses: { title: 'Underpayment fixture', default_access_days: 60 } }
    const [detail, list] = await Promise.all([readPage('/dashboard/orders/' + order), readPage('/dashboard/orders')])
    const record = list.match(/<ul class="record-list">([\s\S]*?)<\/ul>/)?.[1]
    assert.ok(record?.includes(order), 'The learner’s order must be returned in the list')
    return {
      storedStatus: orderAudit.status,
      netReceived: orderAudit.received_paise - orderAudit.refunded_paise,
      detailStatus: detail.match(/<h2>([^<]+)<\/h2>/)?.[1],
      listStatus: record.match(/<p>([^<]+?) · ₹5,000\.00/)?.[1],
      showsVerifiedCredit: /Verified amount received <strong>₹1,000\.00<\/strong>/.test(detail),
      detailBalance: detail.match(/Outstanding balance <strong>([^<]+)<\/strong>/)?.[1] ?? null,
      listBalance: record.match(/Outstanding balance (₹[^<]+)/)?.[1] ?? null,
      paymentInstruction: detail.match(/Pay (₹[0-9,.]+) by UPI/)?.[1] ?? null,
    }
  }

  try {
    await applyLearningMigrations(db)
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,now())',
      [owner.user.id, owner.user.email, learner.user.id, learner.user.email])
    await db.query("update public.profiles set role='super_admin' where id=$1", [owner.user.id])
    await db.query("insert into public.courses(id,title,status,price_paise) values($1,'Underpayment fixture','published',500000)", [fixtureCourse])
    const { rows: [{ id: order }] } = await asAccount(learner, () =>
      db.query('select public.start_checkout($1,null,null) as id', [fixtureCourse]))
    const readOrder = async () => (await db.query(
      'select *,received_paise::int,refunded_paise::int from public.course_orders where id=$1', [order]
    )).rows[0]

    await credit(order, 100000, 'AUDIT-UNDERPAY-FIRST')
    const partial = await snapshot(order, readOrder)
    await credit(order, 400000, 'AUDIT-UNDERPAY-BALANCE')
    const complete = await snapshot(order, readOrder)

    assert.deepEqual({ partial, complete }, {
      partial: {
        storedStatus: 'paid', netReceived: 100000, detailStatus: 'Partially paid', listStatus: 'Partially paid',
        showsVerifiedCredit: true, detailBalance: '₹4,000.00', listBalance: '₹4,000.00', paymentInstruction: '₹4,000.00',
      },
      complete: {
        storedStatus: 'paid', netReceived: 500000, detailStatus: 'Paid · awaiting approval', listStatus: 'Paid · awaiting approval',
        showsVerifiedCredit: false, detailBalance: null, listBalance: null, paymentInstruction: null,
      },
    })
  } finally {
    orderAudit = null
    await db.close()
  }
})

async function financeJourney(kind) {
  const [, owner, learner] = [...fixtureSessions.values()]
  const db = new PGlite()
  const as = async (account, run) => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [account.user.id])
    await db.exec('set role authenticated')
    try { return await run() } finally { await db.exec('reset role') }
  }
  const page = async (path, account) => {
    const result = await fetch(configured + path, { headers: { Cookie: account.cookie }, signal: AbortSignal.timeout(10000) })
    assert.equal(result.status,200)
    return (await result.text()).replaceAll('<!-- -->','')
  }
  try {
    await applyLearningMigrations(db)
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,now())', [owner.user.id,owner.user.email,learner.user.id,learner.user.email])
    await db.query("update public.profiles set role='super_admin' where id=$1",[owner.user.id])
    await db.query("insert into public.courses(id,title,status,price_paise) values($1,'Audit finance course','published',500000)",[fixtureCourse])
    const order=(await as(learner,()=>db.query('select public.start_checkout($1,null,null) as id',[fixtureCourse]))).rows[0].id
    const bank=(type,amount,reference,credit=null)=>as(owner,()=>db.query("select public.record_dated_bank_event($1,$2,$3,$4,'Audit bank event',(now() at time zone 'Asia/Kolkata')::date,$5)",[order,type,amount,reference,credit]))
    const snapshot=async()=>{
      orderAudit={...(await db.query('select * from public.course_orders where id=$1',[order])).rows[0],courses:{title:'Audit finance course',default_access_days:60}}
      financeAudit=(await as(owner,()=>db.query('select * from public.finance_checkout_orders(null,null,null,null,null,null,null) where id=$1',[order]))).rows[0]
      assert.ok(financeAudit,'The finance list must receive the actual database function result')
      const [detail,learnerList,financeList]=await Promise.all([page('/dashboard/orders/'+order,learner),page('/dashboard/orders',learner),page('/dashboard/orders',owner)])
      return {detail,learnerList,financeList}
    }
    if(kind==='large') {
      for (const suffix of ['ONE','TWO','THREE']) await bank('payment',800000000,'FINANCE-LARGE-'+suffix)
      const stored=(await db.query('select received_paise from public.course_orders where id=$1',[order])).rows[0].received_paise
      assert.equal(String(stored),'2400000000')
      financeAudit=(await as(owner,()=>db.query('select * from public.finance_checkout_orders(null,null,null,null,null,null,null) where id=$1',[order]))).rows[0]
      assert.equal(String(financeAudit.received_paise),'2400000000')
      const list=await page('/dashboard/orders',owner)
      assert.match(list,/Audit finance course/)
      assert.match(list,/Reconciliation required/)
      assert.match(list,/Excess received ₹2,39,95,000\.00/)
    } else if(kind==='under') {
      await bank('payment',100000,'FINANCE-PARTIAL-ONE')
      const partial=await snapshot()
      assert.match(partial.financeList,/Partially paid/)
      assert.match(partial.financeList,/Outstanding balance ₹4,000\.00/)
      await bank('payment',400000,'FINANCE-PARTIAL-TWO')
      const paid=await snapshot()
      assert.match(paid.financeList,/Paid · awaiting approval/)
      assert.doesNotMatch(paid.financeList,/Outstanding balance/)
    } else {
      await bank('payment',600000,'FINANCE-EXCESS-ONE')
      const excess=await snapshot()
      for(const html of [excess.detail,excess.learnerList,excess.financeList]) {
        assert.match(html,/Reconciliation required/)
        assert.match(html,/Excess (?:received )?(?:<strong>)?₹1,000\.00/)
      }
      assert.doesNotMatch(excess.detail,/Pay ₹[\d,]+\.\d{2} by UPI/)
      await as(owner,()=>assert.rejects(db.query('select public.approve_paid_course($1)',[order])))
      const credit=(await db.query("select id from public.bank_payment_events where order_id=$1 and kind='payment'",[order])).rows[0].id
      await bank('refund',100000,'FINANCE-EXCESS-REFUND',credit)
      const settled=await snapshot()
      for(const html of [settled.detail,settled.learnerList,settled.financeList]) {
        assert.match(html,/Paid · awaiting approval/)
        assert.doesNotMatch(html,/Excess received/)
      }
      await as(owner,()=>db.query('select public.approve_paid_course($1)',[order]))
      assert.equal((await db.query('select status from public.course_orders where id=$1',[order])).rows[0].status,'approved')
    }
  } finally { orderAudit=null; financeAudit=null; await db.close() }
}

test('Audit follow-up: finance list reflects real partial and completed bank credits', async () => financeJourney('under'))
test('Audit follow-up: excess receipts require reconciliation until the refund', async () => financeJourney('over'))
test('Audit follow-up: finance list preserves 64-bit cumulative receipts', async () => financeJourney('large'))
