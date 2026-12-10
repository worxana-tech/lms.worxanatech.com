import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'

const origin = 'http://127.0.0.1:3101'
const url = process.env.SUPABASE_URL
if (url !== 'https://nmbrixsegncvnjnrqqik.supabase.co' || process.env.PGUSER !== 'postgres.nmbrixsegncvnjnrqqik') throw Error('Only the isolated staging project is allowed')
const admin = createClient(url, process.env.SUPABASE_RECOVERY_SECRET, { auth: { persistSession: false } })
const suffix = randomBytes(8).toString('hex'), password = randomBytes(18).toString('base64url')
const course = randomUUID(), lesson = randomUUID(), question = randomUUID()
const sql = q => execFileSync('psql', ['-X','-A','-t','--dbname=postgres','--set=ON_ERROR_STOP=1','--command',q], { encoding:'utf8' }).trim()
let browser, server, driveId, driveToken
try {
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:process.env.BACKUP_GOOGLE_CLIENT_ID,client_secret:process.env.BACKUP_GOOGLE_CLIENT_SECRET,refresh_token:process.env.BACKUP_GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'})})
  if(!tokenResponse.ok) throw Error(`Drive token request failed (${tokenResponse.status})`)
  driveToken=(await tokenResponse.json()).access_token
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x120:d=1','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart','-y','/tmp/worxana-dummy.mp4'])
  const video=await readFile('/tmp/worxana-dummy.mp4')
  const boundary='worxanatestboundary'
  const metadata=JSON.stringify({name:`STAGING-ONLY-${suffix}.mp4`,mimeType:'video/mp4'})
  const body=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`),video,Buffer.from(`\r\n--${boundary}--\r\n`)])
  const uploaded=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{authorization:`Bearer ${driveToken}`,'content-type':`multipart/related; boundary=${boundary}`},body})
  if(!uploaded.ok) throw Error(`Drive dummy video upload failed (${uploaded.status})`)
  driveId=(await uploaded.json()).id
  const direct=`https://www.googleapis.com/drive/v3/files/${driveId}?alt=media`
  assert.equal((await fetch(direct)).ok,false,'anonymous Drive read must fail')
  const owned=await fetch(direct,{headers:{authorization:`Bearer ${driveToken}`}})
  assert.equal(owned.status,200);assert.deepEqual(Buffer.from(await owned.arrayBuffer()),video)
  console.log('PASS staging: private dummy Drive video uploaded, owner read bytes, anonymous read denied')
  const people = []
  for (const name of ['owner','learner','stranger']) {
    const email = `paid-journey-${suffix}-${name}@example.test`
    const {data,error} = await admin.auth.admin.createUser({ email, password, email_confirm:true, user_metadata:{full_name:`Test ${name}`} })
    if (error) throw error
    people.push({ email, id:data.user.id })
  }
  const [owner,learner] = people
  sql(`update public.profiles set role='super_admin' where id='${owner.id}';
    insert into public.courses(id,title,status,price_paise) values ('${course}','STAGING ONLY Dummy Paid Journey','published',500000);
    insert into public.lessons(id,course_id,title,published,body,has_handout,drive_url) values ('${lesson}','${course}','Dummy lesson',true,'Staging-only lesson content.',true,'https://drive.google.com/file/d/${driveId}/view');
    insert into public.course_quizzes(course_id,title,pass_percent,attempt_limit,published) values ('${course}','Dummy quiz',100,2,false);
    insert into public.quiz_questions(id,course_id,prompt,choices,correct_choices,position) values ('${question}','${course}','Pick the correct answer',array['Correct','Wrong'],array[1],1);
    update public.course_quizzes set published=true where course_id='${course}';`)
  sql(`set role authenticated; select set_config('request.jwt.claim.sub','${owner.id}',false); select public.confirm_restricted_drive('${course}','${lesson}','https://drive.google.com/file/d/${driveId}/view'); reset role;`)
  let pdfText='%PDF-1.4\n';const offsets=[0]
  for(const object of ['<</Type /Catalog /Pages 2 0 R>>','<</Type /Pages /Kids [3 0 R] /Count 1>>','<</Type /Page /Parent 2 0 R /MediaBox [0 0 200 200]>>']) { offsets.push(Buffer.byteLength(pdfText));pdfText+=`${offsets.length-1} 0 obj\n${object}\nendobj\n` }
  const xref=Buffer.byteLength(pdfText);pdfText+=`xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<</Size 4 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  const pdf=Buffer.from(pdfText)
  const uploadedPdf=await admin.storage.from('course-handouts').upload(`${course}/${lesson}/handout.pdf`,pdf,{contentType:'application/pdf'})
  if(uploadedPdf.error)throw uploadedPdf.error
  server = spawn('node',['node_modules/next/dist/bin/next','start','-p','3101'],{env:{...process.env,APP_URL:origin,AUTH_CAPTCHA:'off',VERCEL_ENV:''},stdio:'ignore'})
  for(let i=0;i<45;i++){try{if((await fetch(`${origin}/account`)).ok)break}catch{};await delay(1000);if(i===44)throw Error('App did not start')}
  browser=await chromium.launch({headless:true})
  const learnerPage=await (await browser.newContext()).newPage()
  const ownerPage=await (await browser.newContext()).newPage()
  const login=async(page,account)=>{await page.goto(`${origin}/account`);await page.getByLabel('Email address').fill(account.email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL('**/dashboard')}
  await login(learnerPage,learner);console.log('PASS staging: learner signed in')
  await learnerPage.goto(`${origin}/courses/${course}`)
  await learnerPage.getByRole('button',{name:/Start order/}).click()
  await learnerPage.waitForURL('**/dashboard/orders/**')
  const order=learnerPage.url().match(/orders\/([0-9a-f-]{36})/)?.[1]
  assert.ok(order,'order URL');assert.match(await learnerPage.locator('body').innerText(),/5,000/)
  const pre=await learnerPage.goto(`${origin}/courses/${course}/lessons/${lesson}`);assert.equal(pre.status(),404)
  const prePdf=await learnerPage.request.get(`${origin}/courses/${course}/lessons/${lesson}/handout`,{maxRedirects:0});assert.equal(prePdf.status(),404)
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
  await learnerPage.goto(`${origin}/courses/${course}/lessons/${lesson}`)
  const recordLink=learnerPage.getByRole('link',{name:'Open recording in Google Drive'})
  assert.equal(await recordLink.getAttribute('href'),`https://drive.google.com/file/d/${driveId}/view`)
  assert.equal(await learnerPage.locator('iframe.lesson-video').getAttribute('src'),`https://drive.google.com/file/d/${driveId}/preview`)
  const pdfResult=await learnerPage.request.get(`${origin}/courses/${course}/lessons/${lesson}/handout`)
  assert.equal(pdfResult.status(),200);assert.deepEqual(await pdfResult.body(),pdf)
  console.log('PASS staging: PDF denied before approval, downloaded byte-for-byte after approval; private Drive link and preview shown')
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
  await learnerPage.getByRole('link',{name:'Verify this certificate'}).click()
  await learnerPage.getByLabel(/holder/i).fill('Test learner')
  await learnerPage.getByRole('button',{name:'Verify certificate'}).click()
  await learnerPage.getByRole('heading',{name:'Certificate verified for Test learner'}).waitFor()
  console.log('PASS staging: receipt, lesson completion, quiz pass, certificate issue and holder verification')
  console.log(`STAGING FIXTURES: course ${course}, order ${order}; clearly labelled synthetic records retained for audit`)
} catch(error) { console.error('Staging journey failed:',error.message); process.exitCode=1 }
finally {
  await browser?.close(); server?.kill()
  if(driveId && driveToken) {
    try { const removed=await fetch(`https://www.googleapis.com/drive/v3/files/${driveId}`,{method:'DELETE',headers:{authorization:`Bearer ${driveToken}`}}); if(!removed.ok) throw Error(`HTTP ${removed.status}`);console.log('Dummy Drive video removed.') }
    catch(error){console.error('Could not remove dummy Drive video:',error.message);process.exitCode=1}
  }
  try { sql(`update public.lessons set has_handout=false where id='${lesson}';`);const result=await admin.storage.from('course-handouts').remove([`${course}/${lesson}/handout.pdf`]);if(result.error)throw result.error;console.log('Dummy staging PDF removed.') }
  catch(error){console.error('Could not remove dummy staging PDF:',error.message);process.exitCode=1}
  try {
    sql(`update public.courses set status='archived' where title='STAGING ONLY Dummy Paid Journey';
      update public.profiles set role='learner', deactivated_at=now() where id in
      (select id from auth.users where email ~ '^paid-journey-[0-9a-f]{16}-(owner|learner|stranger)@example[.]test$');`)
    console.log('Staging-only dummy courses archived and synthetic accounts deactivated.')
  } catch (error) { console.error('Staging cleanup failed:', error.message); process.exitCode=1 }
}

