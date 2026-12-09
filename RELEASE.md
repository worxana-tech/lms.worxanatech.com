# Worxana pilot release

The pilot uses the Worxana GitHub repository, Netlify Free and Supabase Cloud. Use `https://lms-worxanatech-com.netlify.app` for `APP_URL` and the Supabase Auth redirects. The custom hostname can be added later. Plan for 50 learners signing in on one shared network.

## Deployment

1. Import the GitHub repository in Worxana's Netlify team and deploy the `main` branch. Set `WORXANA_HOSTED=1`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `APP_URL` in the Netlify project. Once Worxana verifies its business UPI address and payee, set `UPI_PAYEE_VPA` and `UPI_PAYEE_NAME`.
2. For a fresh Supabase database, apply migrations `001` through `029` in order. Deploy `supabase/functions/special-handout/index.ts` as the `special-handout` function in both Supabase projects. It uses the keys available inside Supabase to check each authenticated learner's current entitlement and serve a private PDF. Apply any pending migrations before deploying the matching Netlify application. For SQL Editor deployments, record the migration IDs and date in the log below after verifying the live schema.
3. In Supabase Auth, set the site URL and allow its verification and recovery callbacks at `/auth/callback?flow=verify` and `/auth/callback?flow=recovery`. Enable custom SMTP with From `info@worxanatech.com`, sender name Worxana Technologies, and credentials held by the approved mailbox or SMTP provider. Resend requires verification of the sending domain `worxanatech.com` to use this address. Once configured, sign up with a controlled outside Gmail address, confirm the account, and request recovery. Verify both messages arrived in the Inbox with the correct From address and working links.
4. Verify ownership of `info@worxanatech.com` for the Super Admin account. Use separate Admin and Learner accounts to check content permissions and access from their dashboards and API sessions.
5. When Worxana schedules the domain switch, add `lms.worxanatech.com` in Netlify and give its DNS vendor the CNAME target shown. After HTTPS works, update `APP_URL` and the Supabase Auth redirects and rerun the deployment check.
6. Set `AUTH_CAPTCHA=off` in Netlify and keep Supabase CAPTCHA off. The Netlify edge rule limits `POST /account` to 120 requests per IP and domain in 60 seconds. In Supabase **Authentication → Rate Limits**, use 300 requests per five minutes for token refreshes and 150 requests per five minutes for sign-ups and sign-ins. After custom SMTP is connected, set **Rate limit for sending emails** to 100 per hour. Set the minimum password length to 8 and turn on **Require current password when updating** for the Supabase Email provider.

## Checks before opening enrolment

- Run `npm test`, `npm run build`, `npm run test:catalogue` and `npm run smoke:deployment -- https://lms-worxanatech-com.netlify.app`. Run the hosted audit in an isolated Supabase project. The deployment smoke script checks the catalogue under 20 simultaneous requests and tests guest access boundaries.
- On staging, confirm that 50 learners can sign in over one minute from the same IP with a few corrections. Separately confirm that 50 new learners from one IP can sign up, receive their confirmation emails and verify their accounts within five minutes. Confirm Netlify returns HTTP 429 above its limit and save the deploy log showing the rule. Verify that a wrong current password is refused and test recovery separately.
- Run the paid journey with staging fixtures. Sign up, buy a course with a coupon, record a simulated bank credit and approve it. Open a PDF, pay for and unlock a special lesson, take a quiz imported from Word, and verify a certificate. Expire the course access and place a new order at the returning price. Verify a different learner cannot read those records.
- Publish the first approved course after Worxana supplies its materials. Set paid recordings to Restricted in Google Drive, share them with eligible learner accounts, then confirm sharing in the lesson editor. Check **Super Admin → Drive sharing to remove** after access expires, is refunded, or is removed. Remove each learner's permission in Drive before using **Mark as removed**. The LMS logs the acknowledgement and keeps a learner off the list while they have active access to the same file through another lesson.
- Check the bank ledger export against order and refund records in IST. Enter the actual bank statement date when recording money received or refunded. A full refund revokes access backed by that purchase and any certificate it funded. A partial refund preserves access. Super Admin can restore a still-approved purchase if its access period is valid. Confirm Worxana's final refund policy before opening checkout.
- If money arrives for a replaced quote, record it on the original order. A verified credit can restore that quote and close its unpaid replacement. If a later order is already paid or approved, record and refund the extra credit on the cancelled order. When a coupon changed the total, enter the verified amount from the statement. Refund and record any excess before approving access. If the verified amount is short, record a full refund before the learner starts a fresh order.
- In **Super Admin → Commerce settings**, review the 72-hour default payment window and coupon dates and limits. Learners can apply a coupon to an open unpaid order. When an old window expires, checkout reopens unchanged quotes and replaces stale quotes using current prices and tax. A replacement uses a coupon if the learner provides a valid code again. Verify funds before closing any order manually.
- In the course editor, check the 365-day default and optionally set a returning price. Expired learners can place a new order. Set access days separately on each special lesson. Changing a course or lesson default leaves existing grants unchanged. Keep checkout GST at zero until Worxana confirms the rate and GSTIN.
- Check that a special-lesson PDF opens after approval and the download is denied immediately after a full refund or expiry. The application serves these PDFs through the `special-handout` Edge Function.
- Test reward coupon, enrolment, payment and quiz notifications. Review Terms, Privacy, Refunds and Contact. Collect Worxana's written approval for the current release scope, including deferred assignments and grading, GST invoices and automatic payment emails.

## Live migration log

| Date (IST) | Migrations | Verification |
| --- | --- | --- |
| 2026-12-09 | `026` | Confirmed the live handout Storage policy uses the authenticated server gate. |
| 2026-12-09 | `027`, `028` | Applied in the SQL Editor and verified the coupon RPC and Drive sharing table. |
| 2026-12-09 | `029` | Applied in the SQL Editor and verified the received amount, revised refund limit and lesson guard. |

## Backup and handover

### Activate the daily backup

1. Use Google Drive under `info@worxanatech.com`. Create a private My Drive folder through the approved Google OAuth app and keep its sharing set to Restricted for the owner alone. Enable Drive API and issue the owner an offline OAuth token with the `drive.file` scope for that folder. Keep the OAuth app in a mode that provides a durable authorization for Worxana.
2. Generate an `age` identity using `age-keygen` on a trusted machine. Store the private identity in Worxana's credential store and keep a recoverable second copy under its control. Copy its public recipient into `WORXANA_BACKUP_AGE_RECIPIENT`.
3. In the Worxana GitHub repo, add Actions variables `WORXANA_BACKUP_SUPABASE_URL`, `WORXANA_DB_HOST`, `WORXANA_DB_USER`, `WORXANA_BACKUP_AGE_RECIPIENT`, `WORXANA_BACKUP_DRIVE_FOLDER` and `WORXANA_BACKUP_GOOGLE_CLIENT_ID`. Use the Supabase direct or session pooler connection on port 5432 from **Connect**. Add Actions secrets `WORXANA_DB_PASSWORD`, `WORXANA_BACKUP_SUPABASE_KEY`, `WORXANA_BACKUP_GOOGLE_CLIENT_SECRET` and `WORXANA_BACKUP_GOOGLE_REFRESH_TOKEN`. If required for TLS, add the Supabase project's CA certificate as `WORXANA_DB_CA`. Keep backup secrets out of Netlify and the repository.
4. Set `WORXANA_BACKUP_ENABLED=true`. Dispatch **Worxana encrypted backup** from the GitHub Actions tab. Verify the run recorded success and the `.age` file appears in the private folder. The workflow runs daily at 02:17 IST, subject to GitHub’s scheduler. The archive includes PostgreSQL `public` and `auth` schemas, all private Storage objects and their checksums. Agree on retention and a missed-backup contact with Worxana.

### Prove a restore

1. Create a separate empty Supabase Cloud project. Apply the application migrations from the backed-up release. Keep its Auth email delivery separate from the live project. Download one encrypted archive using the Drive owner account.
2. With Node 24, dependencies installed, `age` and a compatible PostgreSQL client on a trusted Linux shell, set `RESTORE_AGE_IDENTITY` to the private identity file, `RESTORE_SUPABASE_URL` and `RESTORE_SUPABASE_KEY` to the isolated project's credentials, and `PGHOST`, `PGUSER` and `PGPASSWORD` to that project's database connection. Set `RESTORE_DB_CA` with the target CA certificate if required.
3. Run `bash scripts/restore-backup.sh /path/to/worxana-YYYY-MM-DD.tar.gz.age`. It checks the target, restores LMS records and Auth users and identities, uploads private files and verifies their hashes. Restore into a fresh isolated project after an incomplete attempt.
4. Verify a profile and enrolment, a quiz submission, and a private handout with the correct access controls. Record the archive date, test project and result. Google Drive lesson recordings remain in Google Drive and are managed through the LMS's links and the recording owner's sharing settings.

[Supabase backup guidance](https://supabase.com/docs/guides/platform/backups) · [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Supabase Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) · [Google Drive upload](https://developers.google.com/workspace/drive/api/guides/manage-uploads) · [Netlify rate limiting](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/)
