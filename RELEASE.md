# Worxana LMS release and handover

Current production uses the Worxana Vercel project and hosted Supabase. The live site is https://lms-worxanatech-com.vercel.app. The intended custom domain is lms.worxanatech.com, subject to the DNS vendor completing the Vercel setup.

This guide describes the settings observed on 10 December 2026. Check the hosting and database dashboards before changing a release. The GitHub repository is https://github.com/worxana-tech/lms.worxanatech.com and the production Vercel project tracks the branch `production` (renamed on GitHub on 18 December 2026). A push to that branch can deploy to production. GitHub's default branch is `main`, which can contain a different revision. Check the active production deployment and commit in Vercel before changing the tracked branch or deploying.

## Current launch status

- Google sign-in was checked on production with the Worxana Super Admin. Email confirmation is off by Worxana's decision.
- On 10 December, the catalogue contained no published courses. Worxana must supply and approve the first course before opening enrolment.
- Supabase custom SMTP was off when checked. Learners cannot rely on email-based password recovery until a sender is configured and delivery is tested. Nagesh can verify a learner by phone and send a generated recovery link privately through WhatsApp.
- The public refund page was removed at Worxana's request. Obtain Worxana's approved refund terms and GST details before taking payments.
- Automatic password reset emails and other transactional emails require verified sender configuration. Check actual notification delivery before promising it to learners.
- Local demo accounts, sample PDFs and the sample Google Drive video are available only with local demo mode. They are not production courses or a live Admin demo.

## Deploying the application

1. Work on a separate branch or checkout. Preserve newer commits and verify the target branch before pushing. The current live production branch is `production` (its name since 18 December 2026).
2. Test with `npm test`, `npm run build`, `npm run test:catalogue`, `npm run test:practice-browser`, `npm run test:quiz-browser` and `npm audit --omit=dev`. For local builds that exercise authenticated pages, set `SUPABASE_URL=http://127.0.0.1:1` and `SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_fixture`.
3. Push the verified commit to the production branch. Check Vercel's deployment status, production alias and commit SHA. After deployment, run `npm run smoke:deployment -- https://lms-worxanatech-com.vercel.app` and open the public site and Super Admin dashboard.
4. Vercel production requires `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_URL`, `AUTH_CAPTCHA=off` and `AUTH_GOOGLE=on`. Manual recovery requires the server-only `SUPABASE_RECOVERY_SECRET`. `UPI_PAYEE_VPA` and `UPI_PAYEE_NAME` configure the manual UPI payee. Store secrets only in the appropriate private server-side settings.
5. On a fresh Supabase project, apply the migrations in filename order, then deploy the `special-handout` Edge Function. Run `202612110032`, `202612110033`, and `202612110034` together in a single transaction: `202612110034` preserves the audited session-time attendance rules that `202612110033` would otherwise replace. Existing projects require only unapplied migrations after checking the current schema and backup. Keep staging and production credentials separate.

Production history was reconciled through `202612120007_platform_settings`. The 38 older versions were recorded without replaying their SQL. For future releases verify a fresh backup, check the linked project, compare `supabase migration list` and review `supabase db push --dry-run`. Use `supabase db push` only for the expected pending migrations. Keep the hosted automatic RLS event trigger in place and explicitly enable RLS on new application tables.

## Authentication and traffic protection

- Supabase email and Google providers are enabled. Google OAuth uses the Supabase project's `/auth/v1/callback`, and Supabase must allow the site's `/auth/callback?flow=google`. The Vercel `APP_URL` must match the site origin. Test Google sign-in after any URL or provider change.
- Passwords must be at least eight characters. Supabase's email provider should require the current password for signed-in password changes. Retest a wrong current password and the separate recovery flow when changing this setting.
- CAPTCHA is off by Worxana's decision. The active Vercel firewall rule `Limit form submissions` applies to POST requests on all paths, with a fixed window of 120 requests per IP in 60 seconds and a 429 response when exceeded. The broader scope protects the login pop-up, which can submit from any page.
- This shared quota also counts quiz, lesson and staff form submissions. A burst test received 429 on 10 December. A 50-learner shared-network test with login, quiz submissions and normal lesson activity remains necessary before a class of that size. Adjust the rule with staging evidence if normal traffic is blocked.
- Supabase rate limits observed on 10 December were 150 sign-up/sign-in requests per IP per five minutes and 300 token refreshes per IP per five minutes. Supabase's own limits also apply.
- For manual recovery, Super Admin opens **Account access and audit log**, verifies the learner by phone, enters a verification note and creates a recovery link. Send the link only to the verified learner using their private WhatsApp conversation. Never put recovery links or server keys in shared logs.

## Course, quiz and payment handover

1. An Admin creates the course and lessons in **Manage courses**. The Super Admin sets pricing, tax and access. Publish only approved content. For the Word importer, open the course, choose **Manage assessment**, save quiz settings, download the template, upload a `.docx`, preview the questions and import them. Unpublish before importing changes and review all correct answers before publishing.
2. Upload PDFs through the lesson editor. Recordings need the learner's Google Drive permission as well as LMS access. Confirm restricted sharing in the lesson editor. When access ends or a recording changes, review **Drive sharing to remove**, remove the corresponding Drive permission and then mark the item removed in the LMS.
3. The HDFC payment QR supplied by Worxana is used for the manual UPI checkout. Super Admin compares the actual bank credit and reference with the order, records the transaction and separately approves access. Refunds must be recorded against the matching credit. Verify the bank entry and the outstanding or excess amount before approval.
4. The default payment window is 72 hours and can be changed in **Coupons and payment window**. Course and special-lesson access periods are set by the Super Admin. Confirm the current values and business policy before publishing.
5. The downloadable invoice is a payment record, not a GST tax invoice. Confirm Worxana's invoicing and tax requirements before issuing tax invoices. The invoice and certificate downloads fall back to the browser print option for names or course titles their PDF fonts cannot represent.
6. Run a full paid journey in isolated staging, including the correct handout, Drive permissions, Word quiz, payment reconciliation and certificate. Verify access is denied to an unenrolled learner. Do not use real bank transfers for this test.

## Email and domain

Leave `AUTH_RESET_EMAIL` unset until delivery is ready. Forgot password shows the platform support email and phone, and the server rejects stale email requests. Super Admins can still generate a private recovery link under Access.

Verify `worxanatech.com` in Resend. Configure Supabase Auth custom SMTP with `smtp.resend.com`, port 465, username `resend` and a domain-scoped sending key in the password field. Use `no-reply@worxanatech.com` and the platform short name. Raise the email limit to at least 100 per hour. Set `AUTH_RESET_EMAIL=on` in Vercel, redeploy and verify one reset email and its link in an authorised external inbox. If delivery fails, unset the flag and redeploy. Email confirmation is a separate setting and stays off.

For the custom site hostname, add `lms.worxanatech.com` to the Vercel project and give the vendor the exact DNS record Vercel displays. After the certificate is active, update `APP_URL`, Supabase's site URL and allowed callbacks, and retest Google sign-in and recovery. Retain the existing Vercel hostname until the replacement is verified.

## Backups and restore

The GitHub workflow `.github/workflows/worxana-backup.yml` can run daily at 02:17 IST and can also be started manually. Its job runs only when `WORXANA_BACKUP_ENABLED=true`. GitHub schedules use the repository's default branch, so check that the workflow on `main` and repository variables refer to the intended production project. Scheduled execution and retention must be checked with the repository owner.

A manually started production backup completed on 10 December 2026 in the `codex/staging-paid-journey` branch. A subsequent manual run from `main` passed and reported that the encrypted backup for that day already existed. The repository setting for the scheduled job was enabled when checked. These checks do not by themselves verify future scheduled execution. The backup verifies database handout references and archived file checksums before uploading an encrypted archive to the owner-only Drive folder. Check the latest Actions run and the Drive folder regularly.

Keep the `age` private recovery identity in a Worxana-controlled credential store with a separately recoverable copy. The archive cannot be decrypted without it. Keep database, Supabase and Google OAuth secrets in GitHub Actions secrets, never in the repository or shared messages.

To test a restore, use a separate empty Supabase project and the matching migrations. On a trusted Linux shell with Node, `age` and a compatible PostgreSQL client, set `RESTORE_AGE_IDENTITY`, `RESTORE_SUPABASE_URL`, `RESTORE_SUPABASE_KEY`, `PGHOST`, `PGUSER`, `PGPASSWORD` and, when needed, `RESTORE_DB_CA`. Run `bash scripts/restore-backup.sh /path/to/archive.tar.gz.age`. Verify an account, enrolment, quiz submission and authorised private PDF. Record the archive, target and result. Google Drive recordings remain in Drive.

## Handover checks

- Confirm an owner for Vercel, Supabase, GitHub, the backup recovery key, the Drive folder, DNS and learner support.
- Confirm the first course title, price, access duration, lessons, PDFs, recording permissions, quiz answer key and completion requirements.
- Confirm payment recipient, GST, refund terms, email plans and written scope decisions with Worxana.
- Verify the live Super Admin and use **Account access and audit log** to grant staff roles to the intended accounts.
- Repeat the isolated paid journey and the 50-person shared-network check before a pilot that depends on them.
