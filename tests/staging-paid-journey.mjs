import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'

const origin = 'http://127.0.0.1:3101'
const url = process.env.SUPABASE_URL
if (url !== 'https://nmbrixsegncvnjnrqqik.supabase.co' || process.env.PGUSER !== 'postgres.nmbrixsegncvnjnrqqik') throw Error('Only the isolated staging project is allowed')
const admin = createClient(url, process.env.SUPABASE_RECOVERY_SECRET, { auth: { persistSession: false } })
const suffix = randomBytes(8).toString('hex'), password = randomBytes(18).toString('base64url')
const course = randomUUID(), lesson = randomUUID(), question = randomUUID()
const sql = q => execFileSync('psql', ['-X','-A','-t','--dbname=postgres','--set=ON_ERROR_STOP=1','--command',q], { encoding:'utf8' }).trim()
let browser, server
try {
  const people = []
  for (const name of ['owner','learner','stranger']) {
    const email = `paid-journey-${suffix}-${name}@example.test`
    const {data,error} = await admin.auth.admin.createUser({ email, password, email_confirm:true, user_metadata:{full_name:`Test ${name}`} })
    if (error) throw error
    people.push({ email, id:data.user.id })
  }
  const [owner,learner,stranger] = people
  sql(`update public.profiles set role='super_admin' where id='${owner.id}';
    insert into public.courses(id,title,status,price_paise) values ('${course}','STAGING ONLY Dummy Paid Journey','published',500000);
    insert into public.lessons(id,course_id,title,published,body) values ('${lesson}','${course}','Dummy lesson',true,'Staging-only lesson content.');
    insert into public.course_quizzes(course_id,title,pass_percent,attempt_limit,published) values ('${course}','Dummy quiz',100,2,false);
    insert into public.quiz_questions(id,course_id,prompt,choices,correct_choices,position) values ('${question}','${course}','Pick the correct answer',array['Correct','Wrong'],array[1],1);
    update public.course_quizzes set published=true where course_id='${course}';`)
  server = spawn('node',['node_modules/next/dist/bin/next','start','-p','3101'],{env:{...process.env,APP_URL:origin,AUTH_CAPTCHA:'off',VERCEL_ENV:''},stdio:'ignore'})
  for(let i=0;i<45;i++){try{if((await fetch(`${origin}/account`)).ok)break}catch{};await delay(1000);if(i===44)throw Error('App did not start')}
  browser=await chromium.launch({headless:true})
  const learnerPage=await (await browser.newContext()).newPage()
  const ownerPage=await (await browser.newContext()).newPage()
  const strangerPage=await (await browser.newContext()).newPage()
  const login=async(page,account)=>{await page.goto(`${origin}/account`);const form=page.locator('main');await form.getByLabel('Email address').fill(account.email);await form.getByLabel('Password',{exact:true}).fill(password);await form.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL('**/dashboard')}
  await login(learnerPage,learner);console.log('PASS staging: learner signed in')
  await learnerPage.goto(`${origin}/courses/${course}`)
  await learnerPage.getByRole('button',{name:/Start order/}).click()
  await learnerPage.waitForURL('**/dashboard/orders/**')
  const order=learnerPage.url().match(/orders\/([0-9a-f-]{36})/)?.[1]
  assert.ok(order,'order URL');assert.match(await learnerPage.locator('body').innerText(),/5,000/)
  const pre=await learnerPage.goto(`${origin}/courses/${course}/lessons/${lesson}`);assert.equal(pre.status(),404)
  console.log('PASS staging: checkout created an unpaid ₹5,000 order and lesson remained locked')
  await login(ownerPage,owner);await ownerPage.goto(`${origin}/dashboard/orders/${order}`)
  await ownerPage.getByLabel('Bank transaction reference').fill(`STAGING-${suffix}`)
  await ownerPage.getByLabel('Transaction date on the bank statement').fill(new Date(Date.now()+19800000).toISOString().slice(0,10))
  await ownerPage.getByLabel('Verification or refund reason').fill('Simulated staging bank credit; no money transferred')
  await ownerPage.getByRole('button',{name:'Record verified payment'}).click()
  await ownerPage.getByRole('button',{name:'Approve course access'}).waitFor()
  await ownerPage.getByRole('button',{name:'Approve course access'}).click()
  await ownerPage.getByText('Order updated.').waitFor()
  console.log('PASS staging: Super Admin recorded simulated payment and approved access')
  await learnerPage.goto(`${origin}/dashboard/orders/${order}`)
  await learnerPage.getByRole('link',{name:'View payment acknowledgement'}).click()
  assert.match(await learnerPage.locator('body').innerText(),/5,000/)
  const receipt = await learnerPage.request.get(`${origin}/dashboard/orders/${order}/receipt/pdf`)
  assert.equal(receipt.status(), 200)
  assert.match(receipt.headers()['content-type'], /application\/pdf/)
  assert.equal((await receipt.body()).subarray(0,5).toString(), '%PDF-')
  await login(strangerPage,stranger)
  const denied = await strangerPage.request.get(`${origin}/dashboard/orders/${order}/receipt/pdf`)
  assert.equal(denied.status(), 404)
  const invoice = await learnerPage.request.get(`${origin}/dashboard/orders/${order}/invoice`)
  assert.equal(invoice.status(), 200)
  assert.match(invoice.headers()['content-type'], /application\/pdf/)
  assert.equal((await invoice.body()).subarray(0,5).toString(), '%PDF-')
  assert.equal((await strangerPage.request.get(`${origin}/dashboard/orders/${order}/invoice`)).status(), 404)
  console.log('PASS staging: receipt and invoice PDFs download for the learner and are denied to another learner')
  await learnerPage.goto(`${origin}/courses/${course}/lessons/${lesson}`)
  await learnerPage.getByRole('button',{name:'Mark complete'}).click()
  await learnerPage.getByText('Lesson completed').waitFor()
  await learnerPage.goto(`${origin}/courses/${course}/quiz`)
  await learnerPage.getByLabel('Correct',{exact:true}).check()
  await learnerPage.getByRole('button',{name:'Submit answers'}).click()
  await learnerPage.getByText('Passed',{exact:true}).waitFor()
  await learnerPage.goto(`${origin}/courses/${course}`)
  await learnerPage.getByRole('button',{name:'Claim certificate'}).click()
  await learnerPage.waitForURL('**/dashboard/certificates/**')
  const certUrl=learnerPage.url();assert.match(await learnerPage.locator('body').innerText(),/STAGING ONLY Dummy Paid Journey/)
  const certPdf = await learnerPage.request.get(certUrl + '/pdf')
  assert.equal(certPdf.status(), 200)
  assert.match(certPdf.headers()['content-type'], /application\/pdf/)
  assert.equal((await certPdf.body()).subarray(0,5).toString(), '%PDF-')
  assert.equal((await strangerPage.request.get(certUrl + '/pdf')).status(), 404)
  console.log('PASS staging: certificate PDF downloads for the learner and is denied to another learner')
  await learnerPage.getByRole('link',{name:'Verify this certificate'}).click()
  await learnerPage.getByLabel(/holder/i).fill('Test learner')
  await learnerPage.getByRole('button',{name:'Verify certificate'}).click()
  await learnerPage.getByRole('heading',{name:'Certificate verified for Test learner'}).waitFor()
  console.log('PASS staging: receipt, lesson completion, quiz pass, certificate issue and holder verification')
  console.log(`STAGING FIXTURES: course ${course}, order ${order}; clearly labelled synthetic records retained for audit`)
} catch(error) { console.error('Staging journey failed:',error.message); process.exitCode=1 }
finally {
  await browser?.close(); server?.kill()
  try {
    sql(`update public.courses set status='archived' where id='${course}';
      update public.profiles set role='learner', deactivated_at=now() where id in
      (select id from auth.users where email ~ '^paid-journey-${suffix}-(owner|learner|stranger)@example[.]test$');`)
    console.log('Staging-only dummy courses archived and synthetic accounts deactivated.')
  } catch (error) { console.error('Staging cleanup failed:', error.message); process.exitCode=1 }
}
