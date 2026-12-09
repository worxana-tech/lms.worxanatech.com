# Worxana pilot release

The pilot uses the Worxana GitHub repository, a commercial Vercel workspace and Supabase Cloud. The first intake is approximately 20 learners.

## Deployment

1. Import the GitHub repository in Worxana's Vercel workspace and deploy the `main` branch. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `APP_URL` with the matching environment values. If Worxana provides an approved business UPI address, set `UPI_PAYEE_VPA`.
2. For a fresh Supabase database, apply the numbered migrations in order. The Worxana hosted project has its foundation, course, payment and assessment schema from SQL Editor runs. Review the actual schema before applying the same files again.
3. In Supabase Auth, set the approved site URL and allow its exact `/auth/callback` redirect. Configure the business email sender. Test registration confirmation and password recovery with a controlled email account.
4. Verify Nagesh's account email and approval before assigning the Super Admin role in the project's Auth and profiles records. Test with separate learner and staff accounts.
5. In Vercel, add `lms.worxanatech.com` and give Worxana's DNS vendor the exact record shown. Verify HTTPS and run the deployment check after the record propagates.

## Checks before opening enrolment

- Run `npm test`, `npm run build` and `npm run test:catalogue`. Run `npm run smoke:deployment -- https://lms.worxanatech.com` when the deployment is public. The script checks the catalogue under 20 simultaneous requests and tests guest access boundaries. Run a separate exercise with 20 signed-in fixture learners submitting a quiz in staging before relying on the exam-day capacity.
- Have staff publish one real course with a Drive recording, a private sample PDF and a quiz. Have a learner log in, submit an order, wait for staff to verify the bank credit and approve access, open the PDF, complete the lessons, pass the assessment and save their certificate. Verify another learner cannot see or download those records.
- Check the bank ledger export against the order and refund records. Confirm the refund and course-access policy. The pilot supports bank-verified manual reconciliation. A live merchant integration requires a confirmed provider, account and sandbox results.
- Send student communications through the approved channels. Registration/reset email delivery and automated payment acknowledgements require the business mail sender. Staff can share course notices through the existing WhatsApp groups.

## Backup and handover

- Assign a Worxana owner and an approved private off-site destination. Schedule daily encrypted database exports and separate copies of the private Storage objects. Keep a dated inventory and log each export.
- Restore a database export and its matching files to an isolated Supabase project. Verify a profile, enrolment, quiz result and private handout before accepting the backup. Agree the retention period and recovery contact with Worxana.
- Hand over access to GitHub, Vercel, Supabase, the email sender and the merchant account. Keep credentials in the relevant team's credential store.

[Supabase backup guidance](https://supabase.com/docs/guides/platform/backups) · [Vercel domains](https://vercel.com/docs/domains)
