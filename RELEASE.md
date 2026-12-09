# Worxana pilot release

The pilot uses the Worxana GitHub repository, Netlify Free and Supabase Cloud. The first intake is approximately 20 learners.

The pilot hostname is `lms.worxanatech.com`. Use it for Netlify, Supabase redirects and the DNS request.

## Deployment

1. Import the GitHub repository in Worxana's Netlify team and deploy the `main` branch. Set `WORXANA_HOSTED=1`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `APP_URL` in the Netlify project. Use the Netlify URL while checking the initial deployment and switch `APP_URL` to the pilot hostname once HTTPS is available there. If Worxana provides an approved business UPI address, set `UPI_PAYEE_VPA`.
2. For a fresh Supabase database, apply migrations `001` through `019` in order. Deploy the matching application after upgrading the database.
3. In Supabase Auth, set the approved site URL and allow its verification and recovery callbacks at `/auth/callback?flow=verify` and `/auth/callback?flow=recovery`. Enable custom SMTP with the verified business From address, provider host, port, user and credential. Send confirmation and recovery tests to a controlled email address outside the Supabase organization. The default sender only delivers to organization members and has a project-wide limit.
4. Verify Nagesh's account email and approval before assigning the Super Admin role in the project's Auth and profiles records. Test with separate learner and staff accounts.
5. In Netlify, add `lms.worxanatech.com` and give Worxana's DNS vendor the exact CNAME target shown. Verify HTTPS and run the deployment check after the record propagates.
6. Set `AUTH_CAPTCHA=off` and redeploy on Netlify. Keep Supabase CAPTCHA off. The Netlify rule limits account form submissions to 60 requests per IP and domain every 60 seconds. Confirm the rule was installed in the deploy log and returns HTTP 429 on staging. Check that 40 learners can sign in through one shared network at the expected pace, including Supabase's own token limits. In Supabase Authentication, set the minimum password length to 8 and turn on **Require current password when updating** for the Email provider. Verify a wrong current password is refused and test password recovery separately.

## Checks before opening enrolment

- Run `npm test`, `npm run build` and `npm run test:catalogue`. Run `npm run smoke:deployment -- https://lms.worxanatech.com` when the deployment is public. The script checks the catalogue under 20 simultaneous requests and tests guest access boundaries. Run a separate exercise with 20 signed-in fixture learners submitting a quiz in staging before relying on the exam-day capacity.
- Have staff publish one real course with a Drive recording, a private sample PDF and a quiz. Have a learner log in, submit an order, wait for staff to verify the bank credit and approve access, open the PDF, complete the lessons, pass the assessment and save their certificate. Verify another learner cannot see or download those records.
- Check the bank ledger export against order and refund records. The pilot supports bank-verified manual reconciliation. A live merchant integration requires a confirmed provider, account and sandbox results.
- A full refund revokes payment-backed enrolment and the associated certificate. A partial refund preserves access. Independently granted access remains valid. Staff can restore access for a still-approved paid order without creating a new one. Enter the actual bank statement date when recording money received or refunded. Older events use their original recorded dates if no statement date was collected.
- Learners have 72 hours to pay a pending order and can reopen an expired window on the same order. A cancellation request ends the payment window and blocks self-service reopening. Staff can still record a verified bank credit on the same order and must check for funds before closing it. Paid renewals require Worxana's policy decision.
- Collect written acceptance for the manual bank/UPI pilot and for deferring learner assignment submissions and manual grading.
- Test in-app notifications for new accounts, enrolment, payment outcomes and quiz results. Registration and recovery email delivery depends on custom SMTP. Automated payment email, tax invoices and the verified gateway remain outstanding. Staff can share course notices through the existing WhatsApp groups.
- Set paid recordings to Restricted in Google Drive, share them with eligible learner accounts, then confirm sharing in the lesson editor. Changing the recording link clears confirmation. Check playback with an enrolled account and denial with an unrelated Google account before opening enrolment.
- Check the course's default access period on a new enrolment and check that the staff expiry override still works. Check present and absent attendance markings, lesson history, ordered learning paths, and timed quiz expiry. Configure a checkout tax rate only after Worxana verifies the applicable rate. The payment acknowledgement remains separate from a tax invoice.

## Backup and handover

- Assign a Worxana owner and an approved private off-site destination. Schedule daily encrypted database exports and separate copies of the private Storage objects. Keep a dated inventory and log each export.
- Restore a database export and its matching files to an isolated Supabase project. Verify a profile, enrolment, quiz result and private handout before accepting the backup. Agree the retention period and recovery contact with Worxana.
- Hand over access to GitHub, Netlify, Supabase, the email sender and the merchant account. Keep credentials in the relevant team's credential store.

[Supabase backup guidance](https://supabase.com/docs/guides/platform/backups) · [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Supabase CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha) · [Netlify DNS](https://docs.netlify.com/manage/domains/configure-domains/configure-external-dns/) · [Netlify rate limiting](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/)
