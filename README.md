# Worxana training LMS

For the current Vercel deployment, authentication, backup and handover instructions, use [RELEASE.md](RELEASE.md). The delivery-phase notes below are historical and should not be used as the current deployment checklist.

## Pilot decisions, 9 December 2026

Build for about 20 students and five initial courses, growing to ten by March and eventually around 20–30. The current site runs on Vercel at `https://lms-worxanatech-com.vercel.app`. The intended custom domain is `lms.worxanatech.com`. Worxana’s vendor manages DNS. This plan updates the hosting, domain, pilot content and access decisions in the earlier budget PDF.

| Service | What it does |
|---|---|
| Next.js on Vercel | Serves the website and runs trusted server-side actions on Worxana’s Vercel team. |
| Supabase Auth and Postgres | Handles sign-in and stores accounts, lessons, enrolments, quiz choices, progress, orders and approval history. |
| Private Supabase Storage | Holds PDF handouts. Before returning a short-lived download link, check the learner’s enrolment. Certificate records live in Postgres and render as printable pages. |
| Google Drive and Meet | Drive hosts recorded lessons. Meet links appear on scheduled sessions. Restricted recordings also need permission in Drive. |
| UPI merchant checkout | Evaluate the open-source UPIPay library against Worxana’s merchant credentials and fee terms. Use an official open-source provider SDK if that is what the issued credentials support. |
| Email and WhatsApp | Proposed pilot default is individual registration and payment emails, with staff posting new-course and new-lesson notices in existing groups. Confirm the sender and announcement channels with Worxana. |

## Delivery phases

1. **Local foundation.** Start the Next.js app and connect the public catalogue to published Supabase courses. Create learner profiles on registration. Verify profile isolation, role defaults and draft visibility. The initial migration and catalogue are in this repository.
2. **Accounts and staff access.** Build sign-in, recovery, profile editing, deactivation, server-enforced role checks and audit logging. Set up Nagesh’s verified account as the first Super Admin. Demonstrate that two learners can only read their own records and an Admin cannot grant themselves finance permissions.
3. **One complete course.** Give Admins course and lesson editing, publishing, ordering and archival. Add private PDFs, Drive lessons, Meet sessions, progress and resume. Demonstrate that an enrolled learner can resume a lesson and download its PDF and that an unenrolled learner is denied. Confirm the Drive sharing rule for paid videos.
4. **Payment and manual access.** Create an order before checkout, persist attempts and verify success, merchant, amount and order reference server-side. Send the payment acknowledgement once. Keep “paid” and “course access approved” separate. Nagesh approves the enrolment and the system records who approved it and when. Test duplicate callbacks, two equal-value orders, retries, failure, refunds and bank-verified manual payments. Give Super Admin reconciliation and CSV export. The client’s manual approval replaces immediate automatic enrolment for the pilot.
5. **Learning and communications.** Build multiple-choice assessments including server-side scoring, pass rules and attempt history. Add completion certificates, learner and staff dashboards, attendance where used, and the agreed messages. Pilot assessments use selectable answers. Written assignments, learner file submissions and manual grading from the original PRD are deferred for client review.
6. **Launch and handover.** Load the initial five courses, test a simultaneous quiz with about 20 learners, review keyboard/mobile access and test purchase through approval and certification. Schedule daily off-site database exports and separate private PDF backups, and restore both in a clean environment. Deploy on Worxana’s Vercel team, attach the hostname and share the required DNS record with the vendor. Verify HTTPS and production email delivery. Hand over account ownership, billing, restore instructions and support contacts.

## Running the starter

The LMS uses Netlify for hosting and hosted Supabase for Auth, Postgres and Storage. For development, run the Next.js preview with `npm ci` and `npm run dev` in Node.js 24. Open `http://localhost:3000`. The catalogue displays a setup notice until the hosted Supabase development project is connected.

For a fresh Supabase development project, apply `supabase/migrations/202612090001_foundation.sql` using its SQL Editor. Copy `.env.example` to `.env.local`, fill in that project's URL and publishable key, and restart the app. Add a published course through the development database to see it in the catalogue. Keep payment credentials and service-role keys out of browser code and source control.

Set `APP_URL` to the app’s approved origin for each environment. In Supabase Authentication → URL Configuration, set the official site URL and allow the exact `/auth/callback` URL for local development and the approved deployments. Email confirmation and password recovery send users to that callback. Verify email delivery and redirects before giving learners access.

## Phase 1 verification

For a local design preview, set `WORXANA_DEMO_MODE=1` before starting Next.js. The preview provides six example courses, role filters, lesson content and a knowledge check. Open `/demo/roles` to switch among the Learner, Admin and Super Admin sample dashboards. Preview actions use browser state. Demo routes are disabled in hosted production.

- `npm test` applies the migration to a local PostgreSQL test engine. It checks profile backfill, default roles, private records, anonymous visibility, publishing changes, database constraints and blocked client writes.
- `npm run build` followed by `npm run test:catalogue` starts the production app against a local fixture API. It covers missing configuration, published results, an empty catalogue, HTML escaping, upstream errors and a timeout.
- `npm run test:supabase` verifies the registration trigger, role restrictions and anonymous catalogue against a **hosted Supabase development project**. It creates and removes a temporary Auth user and test courses. Apply the migration to that project first. Save the project reference and the development keys in `.env.test.local`, which Git ignores. Keep the test secret separate from the application environment. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

```dotenv
SUPABASE_TEST_PROJECT_REF=<development project reference>
SUPABASE_TEST_PUBLISHABLE_KEY=<development publishable key>
SUPABASE_TEST_ADMIN_KEY=<development secret key>
```

The Auth trigger creates learner profiles. Row-level security protects profile reads, and the database controls who can change records. The profile foreign key preserves learner records by requiring explicit profile handling before an Auth user can be hard-deleted.

Signed-in users can update their name under **My account → Edit profile**. Newly issued certificates use the current name and previously issued certificates keep their original record.

## Course publishing

Apply `supabase/migrations/202612090002_courses.sql` after the foundation migration. A staff account can open **My account → Manage courses**, create a course, order and publish lessons, add Drive and Meet links, and upload one private PDF per lesson. The upload limit is 4 MB. Drive controls sharing for the linked recordings.

A Super Admin can grant a verified learner account access to a published course by email and record the reason. The learner sees the course in their dashboard, can open its published lessons, and can resume their last opened lesson. The LMS preserves completion history when a course is archived.

For the manual payment pilot, set a course price and optionally set `UPI_PAYEE_VPA` to Worxana's verified business UPI address. Super Admin records the amount, transaction date and bank reference, then approves access separately. Finance reports use the transaction date. A full refund revokes payment-backed access and its certificate. Keep the approved merchant setup separate from the manual pilot.

Apply `202612090004_assessments.sql` for assessments and certificates. In the course editor, open **Manage assessment**, set the pass mark and attempt limit, add questions, and publish the quiz. Mark multiple correct choices to show checkboxes. A two-choice question can cover true or false. Unpublish a quiz before changing its questions. Learners can claim a printable, verifiable certificate after passing and completing all published lessons. Staff can record attendance against lessons with a Meet link.

Apply `202612090005_staff_audit.sql` for **Account access and audit log**, free self-enrolment and the updated dashboards. Worxana still needs to bootstrap the first verified Super Admin. Afterwards, Super Admins can manage other verified accounts by email. Changes to account roles, courses, lessons, quizzes and questions are audited. A confirmed manual payment also opens a printable acknowledgement from the order page.

Apply migrations `006` through `008` for the pilot operations pages. Course Admins share an operational scope across courses they manage. They can view learner learning histories and grant access to courses without a price. Super Admins can also grant paid course access, see all finance records, deactivate accounts, and reconcile bank payments. Revoking an enrolment preserves its learning history. Course certificate rules cover published lesson completion, quiz requirements and attendance. The learner dashboard includes in-app notifications, progress and scheduled Meet sessions.

Migrations `009` through `015` add the later pilot updates. Public course pages show published lesson titles. A published quiz stays part of certificate eligibility during editing, and timed attempts keep their original deadline. Staff can manage ordered learning paths, lesson revisions, attendance corrections and enrolment expiry. Worxana must confirm Drive sharing and any checkout tax rates before enabling them for learners. The current production decision is CAPTCHA off. See RELEASE.md for the Vercel firewall rule and shared-network test.

The application requires HTTPS for hosted Supabase connections and sets HttpOnly session cookies with Secure flags in hosted environments. Vercel Production sends HSTS. Supabase encrypts its managed data at rest. Application servers read authorised records to grade quizzes, reconcile payments and deliver lessons. These server-side workflows use TLS and access controls, so they do not provide client-only end-to-end encryption.

## Inputs for the hosted pilot

- A Worxana-owned Vercel team and Supabase project. Begin locally for ₹0 additional software cost. Vercel Pro starts at $20/month with one deploying seat. Supabase Free is the proposed pilot tier. Allow for merchant charges, email, storage overages and applicable tax.
- A sample lesson title, a Drive link, a handout PDF, a few MCQs with correct answers, and the passing score.
- Nagesh’s account email, an approved sender address and the merchant/provider name. Confirm the provider’s supported API, fees, refund rules and sandbox access. Enter private keys directly into the hosting secrets settings.
- A Worxana owner for daily backups and a private off-site backup destination. The DNS vendor is already available when the site is ready.

[Vercel plans](https://vercel.com/pricing) · [Supabase plans](https://supabase.com/pricing) · [UPIPay](https://github.com/iamrobinsharaya/upipay) · [Supabase backups](https://supabase.com/docs/guides/platform/backups)
