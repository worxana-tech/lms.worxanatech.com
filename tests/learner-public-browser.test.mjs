import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import { startNextFixture, stopNextFixtures } from './helpers/next-fixture.mjs'
import { startWaitingProxy } from './helpers/waiting-proxy.mjs'

// Local Supabase only. The public Home, course list, footer and certificate check for visitors, and Home,
// My progress, the course page, the lesson list and orders for a learner, on a desktop and a phone.
const url = 'http://127.0.0.1:54321'
const desktop = { width: 1280, height: 609 }
const phone = { width: 375, height: 812 }
const sizes = [desktop, phone]
const learnerEmail = 'learner@worxana.test'
const check = async query => {
  const { error, data } = await query
  if (error) throw Error('Local fixture query failed: ' + error.code + ' ' + error.message)
  return data
}
const db = process.env.SUPABASE_URL === url && process.env.LOCAL_SERVICE
  ? createClient(url, process.env.LOCAL_SERVICE, { auth: { persistSession: false, autoRefreshToken: false } }) : null
const inDays = days => new Date(Date.now() + days * 86400000).toISOString()

async function signIn(context, app, email) {
  await context.clearCookies()
  const client = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await check(db.auth.admin.generateLink({ email, type: 'magiclink' }))
  const { session } = await check(client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' }))
  const chunks = ('base64-' + Buffer.from(JSON.stringify(session)).toString('base64url')).match(/.{1,3000}/g)
  await context.addCookies(chunks.map((value, i) => ({
    url: app, name: 'sb-127-auth-token' + (chunks.length > 1 ? '.' + i : ''), value, httpOnly: true,
  })))
}

// Each group has its own app and proxy, so answers faked for one never reach the other.
async function start(t, email) {
  assert.ok(db && process.env.SUPABASE_PUBLISHABLE_KEY, 'Use only a loopback Supabase stack with local fixture keys.')
  const proxy = await startWaitingProxy(url)
  const apps = []
  let browser
  t.after(async () => {
    await browser?.close()
    await stopNextFixtures(apps)
    proxy.close()
  })
  const app = await startNextFixture({ SUPABASE_URL: proxy.url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
  browser = await chromium.launch({ channel: process.env.WORXANA_AUDIT_BROWSER || undefined })
  const context = await browser.newContext({ viewport: desktop, reducedMotion: 'reduce' })
  if (email) await signIn(context, app, email)
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const open = async (path, size) => {
    if (size) await page.setViewportSize(size)
    const response = await page.goto(app + path, { waitUntil: 'networkidle' })
    await page.locator('main').filter({ visible: true }).first().waitFor()
    return response
  }
  return { app, proxy, browser, context, page, open }
}
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const reads = (path, name) => path === '/rest/v1/' + name

test('visitor and learner screens', { timeout: 240000, concurrency: 2 }, async t => {
  await Promise.all([
    t.test('visitors', async t => {
      const { app, proxy, page, open } = await start(t)
      const course = (n, status, level) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, title: `Fixture course ${n}`, summary: 'What you will learn.',
        category: 'ITSM', level, duration_minutes: 600, price_paise: 500000, tax_basis_points: 0, free_enrolment: false, thumbnail_url: null, status })
      let courses = [], broken = false, social = {}
      const settings = (await check(db.from('platform_settings').select('*')))[0]
      // The stand-in keeps the database's own filter, so a draft only shows if the app asks for drafts.
      proxy.fake = url => {
        if (reads(url.pathname, 'platform_settings')) return { body: { ...settings, ...social } }
        if (!reads(url.pathname, 'courses')) return
        if (broken) return { status: 500, body: { message: 'down' } }
        const wanted = url.searchParams.get('status')?.replace(/^eq\./, '')
        return { body: courses.filter(item => !wanted || item.status === wanted) }
      }
      // Settings are kept between requests, so the social group gets an app of its own below.
      const cards = () => page.locator('main .course-card').filter({ visible: true })

      await t.test('Home shows the phone until a course is published, then up to three courses', async () => {
        const drafts = [course(8, 'draft', 'beginner'), course(9, 'archived', 'beginner')]
        for (const size of sizes) {
          const phoneShown = async () => {
            await open('/', size)
            assert.equal(await page.locator('.pv-phone').count(), 1)
            assert.equal(await page.locator('.hero-courses').count(), 0)
            assert.equal(await cards().count(), 0)
          }
          courses = drafts
          await phoneShown()
          for (const count of [1, 2, 3, 4]) {
            courses = [...drafts, ...Array.from({ length: count }, (_, i) => course(i + 1, 'published', 'beginner'))]
            await open('/', size)
            assert.equal(await page.locator('.pv-phone').count(), 0)
            assert.equal(await cards().count(), Math.min(count, 3))
            assert.equal(await page.getByText('Fixture course 8').count() + await page.getByText('Fixture course 9').count(), 0)
            await page.getByRole('link', { name: count > 1 ? `See all ${count} courses` : 'See the course list' }).waitFor()
            assert.ok(await fits(page))
          }
          await page.getByRole('link', { name: 'See all 4 courses' }).click()
          await page.waitForURL(app + '/catalogue')
          courses = drafts
          await phoneShown()
          broken = true
          await phoneShown()
          broken = false
        }
        for (const [hash, target] of [['#practice', '/practice'], ['#catalogue', '/catalogue'], ['#paths', '/learning-paths']]) {
          await page.goto('about:blank')
          await page.goto(app + '/' + hash)
          await page.waitForURL(app + target)
        }
      })

      await t.test('the course list filters by level and by words together', async () => {
        courses = [course(1, 'published', 'beginner'), course(2, 'published', 'beginner'), course(3, 'published', 'advanced'), course(4, 'published', null)]
        for (const size of sizes) {
          await open('/catalogue', size)
          const level = page.getByRole('group', { name: 'Filter by level' })
          assert.deepEqual(await level.getByRole('button').allTextContents(), ['All', 'Beginner', 'Advanced'])
          assert.equal(await cards().count(), 4)
          await level.getByRole('button', { name: 'Beginner' }).click()
          assert.equal(await cards().count(), 2)
          assert.equal(await level.getByRole('button', { name: 'Beginner' }).getAttribute('aria-pressed'), 'true')
          await page.getByLabel('Search courses').fill('course 2')
          assert.equal(await cards().count(), 1)
          assert.equal((await page.locator('.result-count').textContent()).trim(), '1 course')
          assert.equal(await page.locator('.result-count').getAttribute('aria-live'), 'polite')
          await page.getByLabel('Search courses').fill('course 3')
          assert.equal(await cards().count(), 0)
          await page.getByLabel('Search courses').fill('')
          await level.getByRole('button', { name: 'All' }).click()
          assert.equal(await cards().count(), 4)
          assert.ok(await fits(page))
          for (const button of await level.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 43.5)
          await page.getByLabel('Search courses').fill('nothing like this')
          await page.getByRole('button', { name: 'Clear filters' }).click()
          assert.equal(await cards().count(), 4)
          assert.equal(await page.getByLabel('Search courses').evaluate(el => el === document.activeElement), true, 'the focus goes to the search')
        }
      })

      await t.test('the footer reaches every public page and hides an empty social group', async () => {
        const footer = page.locator('footer')
        for (const size of sizes) {
          await open('/catalogue', size)
          const mail = footer.locator('a[href^="mailto:"]')
          assert.equal(await mail.evaluate(link => { const text = document.createRange(); text.selectNodeContents(link); return text.getClientRects().length }), 1, 'the email stays on one line')
          assert.deepEqual(await footer.locator('nav').evaluateAll(all => all.map(nav => nav.ariaLabel)), ['Learn', 'Help', 'Policies'])
          for (const link of await footer.locator('a').all()) assert.ok((await link.boundingBox()).height >= 43.5, await link.textContent())
        }
        assert.ok((await footer.boundingBox()).height <= 480)
        const links = await footer.locator('a').evaluateAll(all => all.map(link => link.getAttribute('href')))
        assert.deepEqual(links.filter(link => link.startsWith('/')),
          ['/catalogue', '/learning-paths', '/practice', '/certificates', '/contact', '/terms', '/privacy'])
        assert.ok(links.some(link => link.startsWith('tel:+')) && links.some(link => link.startsWith('mailto:')))
        for (const link of links.filter(link => link.startsWith('/'))) assert.equal((await page.request.get(app + link)).status(), 200, link)
      })

      await t.test('pages have their own titles and unknown addresses stay 404', async () => {
        courses = [course(1, 'published', 'beginner')]
        const titles = []
        for (const path of ['/catalogue', '/learning-paths', '/practice', '/certificates', '/account', '/account?mode=signup', '/account?mode=reset', '/terms', '/privacy', '/contact']) {
          assert.equal((await open(path)).status(), 200, path)
          titles.push(await page.title())
        }
        assert.equal(new Set(titles).size, titles.length, titles.join(', '))
        for (const title of titles) assert.equal(title.split(' | ').length, 2, title)
        const descriptions = []
        for (const path of ['/', '/terms', '/privacy', '/contact']) {
          await open(path)
          descriptions.push(await page.locator('meta[name="description"]').getAttribute('content'))
        }
        assert.equal(new Set(descriptions).size, 4, descriptions.join(' | '))
        proxy.fake = null
        const draft = (await check(db.from('courses').select('id,title').eq('status', 'draft').limit(1)))[0]
        for (const path of ['/courses/' + randomUUID(), '/courses/' + draft.id, '/practice/nope', '/nothing-here']) {
          const response = await page.request.get(app + path)
          const html = await response.text()
          assert.equal(response.status(), 404, path)
          assert.match(html, /<title>Page not found/, path)
          assert.ok(!html.includes(draft.title), path)
        }
        const [{ id, course_id }] = await check(db.from('lessons').select('id,course_id').eq('published', true).limit(1))
        assert.equal((await page.request.get(app + `/courses/${course_id}/lessons/${id}`, { maxRedirects: 0 })).status(), 307)
      })

      await t.test('on a phone the enrol button is above the bottom menu, and the way back says Courses', async () => {
        const offered = await check(db.from('courses').select('id,title').eq('status', 'published').in('title', ['ServiceNow Platform Fundamentals', 'Flow Designer and Automation']))
        assert.equal(offered.length, 2)
        for (const { id, title } of offered) {
          await open('/courses/' + id, phone)
          const button = await page.getByRole('link', { name: 'Sign in to enrol' }).filter({ visible: true }).first().boundingBox()
          const menu = await page.locator('nav.tab-bar').filter({ visible: true }).boundingBox()
          assert.ok(button.y + button.height <= menu.y, `${title}: the button ends at ${button.y + button.height}, the menu starts at ${menu.y}`)
          await page.locator('main').getByRole('link', { name: 'Courses', exact: true }).filter({ visible: true }).first().waitFor()
        }
      })

      await t.test('anyone can check a certificate, and a wrong answer never says why', async t => {
        const taken = (await check(db.from('course_certificates').select('learner_id'))).map(row => row.learner_id)
        const holder = (await check(db.from('profiles').select('id').eq('role', 'learner'))).find(row => !taken.includes(row.id))
        const made = []
        t.after(async () => { await check(db.from('course_certificates').delete().in('id', made)) })
        const spare = await check(db.from('courses').select('id').limit(3))
        const issue = async (index, extra) => {
          const id = randomUUID()
          await check(db.from('course_certificates').insert({ id, course_id: spare[index].id, learner_id: holder.id, learner_name: 'Fixture Holder',
            course_title: 'Fixture certificate course', ...extra }))
          made.push(id)
          return id
        }
        const old = '2025-01-02T00:00:00Z'
        const valid = await issue(0, {}), cancelled = await issue(1, { revoked_at: new Date().toISOString(), revocation_reason: 'Fixture' })
        const expired = await issue(2, { issued_at: old, expires_at: '2026-01-02T00:00:00Z' })
        const id = page.getByLabel('Certificate ID or link'), name = page.getByLabel('Name on the certificate')
        const button = page.getByRole('button', { name: 'Check certificate' })
        const ask = async (certificate, holder) => {
          await id.fill(certificate)
          await name.fill(holder)
          const answered = page.waitForResponse(response => response.request().method() === 'POST')
          await button.click()
          await answered
          await page.getByRole('button', { name: 'Check certificate' }).waitFor()
          await page.waitForTimeout(150)
          return (await page.locator('main [aria-live]').innerText()).trim()
        }
        for (const size of sizes) {
          await open('/certificates', size)
          await button.click()
          assert.equal(await id.evaluate(input => input.validity.valueMissing), true)
          for (const text of [valid, 'https://lms.example.org/certificates/' + valid + '?from=cv']) {
            const answer = await ask(text, 'fixture holder')
            assert.match(answer, /Certificate verified for Fixture Holder/)
            assert.match(answer, /Fixture certificate course/)
          }
          assert.match(await ask(expired, 'Fixture Holder'), /This certificate expired on 2026-01-02/)
          const wrong = await ask(valid, 'Someone Else')
          assert.match(wrong, /No valid certificate matches/)
          assert.equal(await id.inputValue(), valid)
          assert.equal(await name.inputValue(), 'Someone Else')
          for (const [text, holder] of [[randomUUID(), 'Fixture Holder'], [cancelled, 'Fixture Holder'], ['not an id', 'Fixture Holder'], ['x'.repeat(10000), 'Fixture Holder']]) {
            assert.equal(await ask(text, holder), wrong)
          }
          assert.ok(await fits(page))
        }
      })

      await t.test('social links show once an address is saved', async t => {
        social = { social_linkedin: 'https://www.linkedin.com/company/fixture', social_youtube: 'https://youtu.be/fixture' }
        const other = await startWaitingProxy(url)
        const apps = []
        t.after(async () => { await stopNextFixtures(apps); other.close() })
        other.fake = url => reads(url.pathname, 'platform_settings') ? { body: { ...settings, ...social } } : undefined
        const address = await startNextFixture({ SUPABASE_URL: other.url, APP_URL: '', VERCEL_ENV: '', WORXANA_HOSTED: '0', NETLIFY: 'false', LOCAL_SERVICE: '' }, apps)
        for (const size of sizes) {
          await page.setViewportSize(size)
          await page.goto(address + '/terms', { waitUntil: 'networkidle' })
          const links = page.getByRole('navigation', { name: 'Social', exact: true }).getByRole('link')
          assert.deepEqual(await links.evaluateAll(all => all.map(link => [link.href, link.target, link.rel])), [
            [social.social_linkedin, '_blank', 'noopener noreferrer'], [social.social_youtube, '_blank', 'noopener noreferrer']])
          for (const link of await links.all()) assert.ok((await link.boundingBox()).height >= 43.5)
          assert.ok(await fits(page))
        }
        assert.ok((await page.locator('footer').boundingBox()).height <= 480)
      })
    }),

    t.test('learner', async t => {
      const { app, proxy, browser, page, open } = await start(t, learnerEmail)
      const [learner] = (await check(db.auth.admin.listUsers({ perPage: 1000 }))).users.filter(user => user.email === learnerEmail)
      const enrolled = await check(db.from('course_enrolments').select('course_id').eq('learner_id', learner.id))
      const ids = enrolled.map(row => row.course_id)
      const lessons = await check(db.from('lessons').select('id,course_id,title').in('course_id', ids).eq('published', true).eq('is_special', false).is('archived_at', null))
      const done = await check(db.from('lesson_progress').select('lesson_id,course_id').eq('learner_id', learner.id).not('completed_at', 'is', null))
      const active = ids.find(id => lessons.filter(row => row.course_id === id).length > done.filter(row => row.course_id === id).length)
      const overview = Array.from({ length: 5 }, (_, i) => ({ course_id: `00000000-0000-4000-8000-00000000000${i + 1}`, title: `Fixture course ${i + 1}`,
        granted_at: inDays(-i), total_lessons: 8, completed_lessons: i + 1, continue_lesson: null, quiz_pending: false }))
      const answer = answers => { proxy.fake = url => {
        const name = url.pathname.replace(/^\/rest\/v1\/(rpc\/)?/, '')
        if (url.pathname.startsWith('/rest/') && Object.hasOwn(answers, name)) return typeof answers[name]?.status === 'number' ? answers[name] : { body: answers[name] }
      } }
      const main = () => page.locator('main').filter({ visible: true })
      // The main buttons a person can see, by their words.
      const mainButtons = () => main().locator('.button:not(.secondary):not(.quiet)').filter({ visible: true }).allTextContents()

      await t.test('Home shows three courses, and the numbers and streak live on My progress', async () => {
        answer({ learner_course_overview: overview })
        for (const size of sizes) {
          await open('/dashboard', size)
          await page.getByRole('link', { name: 'See all 5 courses' }).waitFor()
          const tiles = page.locator('#your-courses .course-tile')
          assert.equal(await tiles.count(), 3)
          for (const gone of ['Learning streak', 'Updates', 'Certificates', 'Day streak', 'Lessons done']) {
            assert.equal(await main().getByText(gone, { exact: true }).count(), 0, gone)
          }
          assert.equal(await main().locator('.streak-card, .streak-grid, .certificate-gallery').count(), 0)
          assert.ok(await fits(page))
          assert.deepEqual(await main().evaluate(main => [...main.querySelectorAll('*')].filter(item =>
            /auto|scroll/.test(getComputedStyle(item).overflowX) && item.scrollWidth > item.clientWidth + 1).map(item => item.className)), [])
          if (size === phone) for (const tile of await tiles.all()) {
            const box = await tile.boundingBox()
            assert.ok(box.height >= 72 && box.height <= 110, 'row height ' + box.height)
            const hit = await tile.evaluate(node => { const box = node.getBoundingClientRect(); node.scrollIntoView({ block: 'center', behavior: 'instant' }); const now = node.getBoundingClientRect()
              return [[8, 8], [box.width - 8, box.height - 8], [box.width / 2, box.height / 2]].map(([x, y]) => document.elementFromPoint(now.x + x, now.y + y)?.closest('a')?.getAttribute('href')) })
            assert.ok(hit.every(href => href?.startsWith('/courses/')), JSON.stringify(hit))
          }
        }
        for (const width of [375, 768, 1024, 1280, 1600, 1920]) {
          await open('/dashboard/progress', { width, height: 900 })
          const metrics = page.locator('.progress-metrics')
          const numbers = await metrics.locator(':scope > div').evaluateAll(all => Object.fromEntries(all.map(item => [item.querySelector('dt').textContent, item.querySelector('dd').textContent])))
          assert.equal(numbers.Courses, '5')
          assert.equal(numbers['Lessons done'], '15')
          assert.ok('Day streak' in numbers && 'Certificates' in numbers)
          const gap = await metrics.evaluate(list => {
            const rows = Map.groupBy([...list.children].map(item => item.getBoundingClientRect()), box => Math.round(box.top))
            const edge = Math.max(...[...rows.values()].flat().map(box => box.right))
            return Math.max(list.getBoundingClientRect().right - edge, ...[...rows.values()].map(row => edge - Math.max(...row.map(box => box.right))))
          })
          assert.ok(gap <= 24, `numbers leave ${gap}px empty at ${width}`)
          assert.ok(await fits(page))
          if (width === 1280) {
            const tops = await page.locator('.analytics-grid > .analytics-panel').evaluateAll(all => all.map(panel => [panel.getBoundingClientRect().top, panel.querySelector('svg.chart, .chart, svg, .chart-empty').getBoundingClientRect().top]))
            assert.ok(Math.abs(tops[0][0] - tops[1][0]) < 1 && Math.abs(tops[0][1] - tops[1][1]) < 1, JSON.stringify(tops))
          }
        }
      })

      await t.test('Home states: no course, nothing left, a class to join, a failure', async () => {
        const none = { learner_course_overview: [], dashboard_sessions: [], course_orders: [] }
        for (const size of sizes) {
          answer(none)
          await open('/dashboard', size)
          await page.getByRole('heading', { name: 'Find your first course' }).waitFor()
          const [browse, free] = await Promise.all(['Browse courses', 'Try a free case'].map(name => page.locator('.empty-copy').getByRole('link', { name }).boundingBox()))
          assert.ok(free.x - browse.x - browse.width >= 8 || free.y >= browse.y + browse.height, 'a gap between the two links')
          assert.doesNotMatch(await page.locator('.suggestions').innerText(), /beginner|intermediate|advanced/)
          assert.equal(await main().locator('.panel').count(), 1)
          assert.deepEqual((await mainButtons()).map(text => text.trim()), ['Browse courses'])
          await page.getByRole('link', { name: 'Try a free case' }).waitFor()
          assert.ok(await main().locator('.suggestions li').count() <= 3)

          answer({ ...none, learner_course_overview: [{ ...overview[0], completed_lessons: 8 }] })
          await open('/dashboard', size)
          await page.getByRole('heading', { name: 'You’re up to date' }).waitFor()
          assert.equal(await page.getByRole('link', { name: 'View my courses' }).getAttribute('href'), '#your-courses')
          await page.getByText('No live class scheduled yet.').waitFor()

          const session = { id: lessons[0].id, course_id: lessons[0].course_id, title: 'Fixture class', course_title: 'Fixture course', starts_at: inDays(2), ends_at: inDays(2.1), in_progress: false }
          answer({ ...none, learner_course_overview: [{ ...overview[0], completed_lessons: 8 }], dashboard_sessions: [session] })
          await open('/dashboard', size)
          assert.match(await page.getByRole('link', { name: 'Open session' }).getAttribute('class'), /secondary/)
          assert.equal(await page.getByRole('link', { name: 'Join on Meet' }).count(), 0)

          const now = { starts_at: inDays(-0.01), ends_at: inDays(0.05) }
          answer({ ...none, learner_course_overview: [{ ...overview[0], completed_lessons: 8 }], dashboard_sessions: [{ ...session, ...now, in_progress: true }],
            lessons: { meet_url: 'https://meet.google.com/abc-defg-hij', session_starts_at: now.starts_at, session_ends_at: now.ends_at, courses: { join_window_minutes: 15 } } })
          await open('/dashboard', size)
          const join = page.getByRole('link', { name: 'Join on Meet' })
          assert.equal(await join.getAttribute('href'), 'https://meet.google.com/abc-defg-hij')
          assert.doesNotMatch(await join.getAttribute('class'), /secondary/)

          answer({ ...none, learner_course_overview: { status: 500, body: { message: 'down' } } })
          await open('/dashboard', size)
          await page.getByText('Your courses could not be loaded.').waitFor()
          assert.equal(await page.getByRole('link', { name: 'Try again' }).getAttribute('href'), '/dashboard')
          assert.equal(await page.getByRole('heading', { name: 'Find your first course' }).count(), 0)
        }
      })

      await t.test('a joined course opens on Continue and the first lesson, with nothing covering the page', async () => {
        answer({})
        for (const size of sizes) {
          await open('/courses/' + active, size)
          const next = main().locator('.buy-card').getByRole('button', { name: /Continue lesson|Start first lesson/ })
          const first = main().locator('.lesson-grid > li').first()
          for (const item of [next, first]) {
            const box = await item.boundingBox()
            assert.ok(box.y >= 0 && box.y + box.height <= size.height, `${Math.round(box.y + box.height)} of ${size.height}`)
          }
          const about = main().locator('details.course-about')
          if (await about.count()) assert.equal(await about.evaluate(node => node.open), false)
          const quizzes = await main().locator('a[href*="/quiz/"]').evaluateAll(all => all.map(link => link.getAttribute('href')))
          assert.ok(quizzes.length)
          assert.equal(new Set(quizzes).size, quizzes.length)
          assert.ok(await fits(page))
        }
        for (const path of ['/courses/' + active, null]) {
          if (!path) answer({ has_course_access: false, course_enrolments: null })
          await open('/courses/' + active, phone)
          const covered = await page.evaluate(() => {
            const card = document.querySelector('.buy-card'), found = [], limit = document.documentElement.scrollHeight - innerHeight
            for (const at of [0, .5, 1]) {
              scrollTo({ top: limit * at, behavior: 'instant' })
              const box = card.getBoundingClientRect()
              for (const item of document.querySelectorAll('main h1, main h2, main h3, main p, main li, footer a')) {
                const other = item.getBoundingClientRect()
                if (!card.contains(item) && other.height && other.left < box.right - 1 && other.right > box.left + 1 && other.top < box.bottom - 1 && other.bottom > box.top + 1) found.push([at, item.textContent.slice(0, 40)])
              }
            }
            return found
          })
          assert.deepEqual(covered, [])
        }
        const numbers = await main().locator('.outline-list > li').evaluateAll(all => all.map(row => [getComputedStyle(row, '::before').content, row.querySelectorAll('.outline-index').length]))
        assert.ok(numbers.length)
        for (const [before, badges] of numbers) assert.deepEqual([['none', 'normal'].includes(before), badges], [true, 1])
      })

      await t.test('every course page state still shows its own message and action', async () => {
        const [real] = await check(db.from('courses').select('*').eq('id', active))
        const base = { ...real, enrolment_kind: 'open', price_paise: 500000, free_enrolment: false, after_expiry: 'read', access_mode: 'days', default_access_days: 90 }
        const outside = { has_course_access: false, course_enrolments: null, course_orders: [] }
        const batch = { id: randomUUID(), name: 'Evening batch', starts_on: '2027-02-01', ends_on: '2027-03-01', enrol_opens_at: inDays(-2), enrol_closes_at: inDays(20),
          class_days: [1, 3], class_starts: '19:00:00', class_ends: '20:00:00', seat_limit: 5, seats_left: 2, waitlist: true, waitlist_count: 0, state: 'open', mine: null, my_position: null, offer_expires_at: null }
        const batches = (...rows) => ({ ...outside, courses: { ...base, enrolment_kind: 'batches' }, course_batch_options: rows.map(row => ({ ...batch, ...row })) })
        const lesson = { id: randomUUID(), title: 'Fixture lesson', module_title: null, position: 1, session_starts_at: null, is_special: false, locked: false, special_price_paise: null,
          opens_at: null, expires_at: null, special_access_days: null, course_expires_at: inDays(90), held: null, available_at: null, session_ends_at: null, release_after_days: null }
        const inside = (...rows) => ({ has_course_access: true, courses: base, learner_lesson_outline: rows.map((row, i) => ({ ...lesson, id: randomUUID(), position: i + 1, ...row })) })
        const order = randomUUID()
        const button = (name, count = 1) => async () => assert.equal(await main().getByRole('button', { name }).filter({ visible: true }).count(), count, String(name))
        const says = text => async () => { await main().getByText(text).filter({ visible: true }).first().waitFor() }
        const states = [
          ['buy', { ...outside, courses: base }, [button(/^Start order · ₹5,000/), async () => assert.equal(await main().getByLabel('Coupon code (optional)').count(), 1)]],
          ['free', { ...outside, courses: { ...base, price_paise: null, free_enrolment: true } }, [button('Enrol for free')]],
          ['by invitation', { ...outside, courses: { ...base, price_paise: null } }, [says(/training coordinator to get enrolled/)]],
          ['pending order', { ...outside, courses: base, course_orders: [{ id: order, status: 'pending' }] }, [async () =>
            assert.equal(await main().getByRole('link', { name: 'View your order' }).getAttribute('href'), '/dashboard/orders/' + order), button(/^Start order/, 0)]],
          ['approved without access', { ...outside, courses: base, course_orders: [{ id: order, status: 'approved' }] }, [says(/Your payment is on record/), button(/^Start order/, 0)]],
          ['read-only after expiry', { ...outside, courses: base, course_enrolments: { expires_at: inDays(-3) }, learner_lesson_outline: [lesson] },
            [says(/Your access ended on/), button('Read'), button(/^Buy this course again/), button(/Continue lesson/, 0)]],
          ['returning price', { ...outside, courses: { ...base, returning_price_kind: 'fixed', returning_price_value: 200000 }, course_enrolments: { expires_at: inDays(-3) }, learner_lesson_outline: [] },
            [says('Returning-learner price'), says('Your previous access has ended.')]],
          ['choose a batch', batches({}), [says('Choose a batch'), says('2 seats left'), async () => {
            assert.equal(await main().getByRole('radio').isChecked(), true)
            assert.equal(await main().getByRole('radio').evaluate(input => input.form?.id), 'enrol-form')
          }, button(/^Start order/)]],
          ['no batch open', batches({ state: 'closed' }), [says(/No batch is taking enrolments right now/), says('Enrolment closed'), button(/^Start order/, 0)]],
          ['no batch yet', batches(), [says(/Check back soon/)]],
          ['full with waitlist', batches({ state: 'full', seats_left: 0 }), [says('Full · waitlist open'), button('Join the waitlist')]],
          ['on the waitlist', batches({ state: 'full', seats_left: 0, mine: 'waitlisted', my_position: 2 }), [says('You’re number 2 on the waitlist'), button('Leave the waitlist')]],
          ['seat offered', batches({ state: 'full', seats_left: 0, mine: 'offered', offer_expires_at: inDays(1) }), [says(/Seat held for you until/), button('Give up this seat'), button(/^Start order/)]],
          ['held by order', inside({}, { held: 'order' }), [says('Finish the previous lesson first'), button('Open')]],
          ['held by date', inside({}, { held: 'date', available_at: inDays(4) }), [says(/^Opens .* IST$/), button('Open')]],
          ['locked special lesson', inside({}, { is_special: true, locked: true, special_price_paise: 90000, special_access_days: 7 }), [says('Locked special lesson'),
            button(/^Unlock lesson · ₹900/), async () => assert.equal(await main().getByLabel('Coupon code (optional)').count(), 1)]],
        ]
        for (const [name, answers, checks] of states) {
          answer({ learner_course_quizzes: [], course_batch_options: [], ...answers })
          await open('/courses/' + active, phone)
          for (const run of checks) await run().catch(error => { throw Error(name + ': ' + error.message) })
          assert.ok(await fits(page), name)
        }
        answer({ ...outside, courses: { ...base, access_mode: 'date', access_until: '2026-01-01', access_ends_on: '2026-01-01' } })
        await open('/courses/' + active + '?order=coupon-expired', phone)
        await page.getByText('This coupon has expired.').filter({ visible: true }).waitFor()
        answer(batches({}))
        await open('/courses/' + active + '?order=batch-full', phone)
        assert.equal(await main().locator('.course-batches').getByText(/has just filled up/).count(), 1)
        answer({ learner_certificate_status: { enabled: true, eligible: false, quiz_rule: 'none', quizzes: [], lessons: { required: 100, met: false, done: 1, total: 3 }, certificate: null, request: null } })
        await open('/courses/' + active + '?certificate=ineligible', phone)
        await page.getByText('The certificate is not available yet. Finish the requirements below first.').filter({ visible: true }).waitFor()
        await page.getByText('Complete 100% of the lessons').filter({ visible: true }).waitFor()
        const context = await browser.newContext({ viewport: phone })
        await signIn(context, app, 'admin@worxana.test')
        const staff = await context.newPage()
        await staff.goto(app + '/courses/' + active, { waitUntil: 'networkidle' })
        assert.equal(await staff.getByRole('link', { name: 'Manage this course' }).filter({ visible: true }).getAttribute('href'), '/dashboard/courses/' + active)
        await context.close()
      })

      await t.test('phones get the lesson list in a sheet', async () => {
        answer({})
        const mine = lessons.filter(row => row.course_id === active)
        const response = await open(`/courses/${active}/lessons/${mine[0].id}`, desktop)
        assert.equal(response.status(), 200)
        const opener = page.getByRole('button', { name: /^Lesson \d+ of \d+$/ })
        assert.equal(await opener.filter({ visible: true }).count(), 0)
        assert.equal(await page.locator('.lesson-outline').filter({ visible: true }).count(), 1)
        await open(`/courses/${active}/lessons/${mine[0].id}`, phone)
        assert.equal(await page.locator('.lesson-outline').filter({ visible: true }).count(), 0)
        await opener.click()
        const sheet = page.getByRole('dialog', { name: 'Lessons' })
        await sheet.waitFor()
        const current = sheet.locator('[aria-current]')
        assert.equal(await current.count(), 1)
        const [row, box] = [await current.boundingBox(), await sheet.boundingBox()]
        assert.ok(row.y >= box.y && row.y + row.height <= box.y + box.height)
        await page.keyboard.press('Escape')
        await sheet.waitFor({ state: 'hidden' })
        assert.equal(await opener.evaluate(node => node === document.activeElement), true)
        await opener.click()
        const other = sheet.locator('.lesson-outline-list a, .lesson-outline-list button').filter({ hasNot: page.locator('[aria-current]') }).last()
        await other.click()
        await page.waitForURL(address => address.pathname.includes('/lessons/') && !address.pathname.endsWith(mine[0].id))
        await opener.waitFor()
        assert.equal(await sheet.count(), 0)
        assert.ok(await fits(page))
      })

      await t.test('orders show the short number and keep the full address', async () => {
        const [order] = await check(db.from('course_orders').select('id').eq('learner_id', learner.id).eq('status', 'approved').limit(1))
        const short = order.id.slice(0, 8).toUpperCase()
        for (const size of sizes) for (const path of ['', '/receipt']) {
          assert.equal((await open('/dashboard/orders/' + order.id + path, size)).status(), 200)
          await main().getByText(new RegExp('(^|Order )' + short + '$')).first().waitFor()
          assert.ok(!(await main().innerText()).toLowerCase().includes(order.id))
          assert.ok(await fits(page))
        }
        assert.match(await page.title(), /^Payment acknowledgement \| /)
      })

      await t.test('a refused or failed save keeps what was typed', async () => {
        const [order] = await check(db.from('course_orders').select('*').eq('learner_id', learner.id).eq('status', 'approved').limit(1))
        proxy.fake = (url, request) => request.method === 'PUT' && url.pathname === '/auth/v1/user' ? { status: 422, body: { code: 422, msg: 'refused' } }
          : reads(url.pathname, 'rpc/close_pending_order') ? { status: 400, body: { code: 'P0001', message: 'refused' } }
          : reads(url.pathname, 'course_orders') ? { body: { ...order, status: 'pending', paid_at: null, approved_at: null, received_paise: 0, payment_due_at: inDays(1) } } : undefined
        await open('/dashboard/profile', phone)
        const name = page.getByLabel('Full name'), number = page.getByLabel('Phone', { exact: true }), about = page.getByLabel('Professional summary')
        await name.fill('Fixture Name')
        await about.fill('Typed summary')
        for (const [typed, message] of [['12', /Enter a phone number with 5 to 30 digits/], ['+91 90000 00000', /couldn’t update your profile/]]) {
          await number.fill(typed)
          await page.getByRole('button', { name: 'Save changes' }).click()
          await page.getByText(message).waitFor()
          assert.deepEqual([await name.inputValue(), await number.inputValue(), await about.inputValue()], ['Fixture Name', typed, 'Typed summary'])
        }
        await open('/dashboard/orders/' + order.id, phone)
        const reason = page.getByLabel('Cancellation reason')
        await reason.evaluate(node => { for (let box = node.closest('details'); box; box = box.parentElement.closest('details')) box.open = true })
        await reason.fill('Typed reason')
        await page.getByRole('button', { name: 'Request cancellation' }).click()
        await page.getByText(/This could not be saved/).waitFor()
        assert.equal(await reason.inputValue(), 'Typed reason')
      })

      await t.test('staff keep the short footer', async () => {
        const context = await browser.newContext({ viewport: desktop })
        await signIn(context, app, 'admin@worxana.test')
        const staff = await context.newPage()
        await staff.goto(app + '/dashboard', { waitUntil: 'networkidle' })
        assert.deepEqual(await staff.locator('footer nav').getByRole('link').allTextContents(), ['Terms', 'Privacy', 'Contact'])
        await context.close()
      })
    }),
  ])
})
