import Link from 'next/link'
import { notFound } from 'next/navigation'

const email = 'info@worxanatech.com'
const pages = {
  terms: { title: 'Terms and conditions', body: <>
    <p>Worxana Technologies provides online training through the Worxana Learning Centre. Keep your account details up to date and protect your sign-in information. Course materials are for your own learning. Ask us before sharing recordings, downloads, or access with someone else.</p>
    <h2>Access periods</h2>
    <p>Course access normally lasts one year from enrolment approval. A course may show a different period. Special lessons can be purchased separately and end on their stated date or when course access ends, whichever comes first. Once access ends, an eligible learner can make a new purchase at the price shown for their account.</p>
    <h2>Orders and coupons</h2>
    <p>Review the price, discount, applicable tax, and total on your order before you pay. Pay the business UPI ID shown by Worxana and share the bank reference and order number so we can verify the transfer. Access follows approval. Coupon availability depends on the eligible products, dates, and usage limits.</p>
    <p>For help with an order, contact Worxana. The <Link href="/refunds">refund and cancellation page</Link> explains how to submit a request.</p>
  </> },
  privacy: { title: 'Privacy policy', body: <>
    <p>Worxana Technologies uses account, enrolment, payment reference, and learning records to run the Learning Centre. We use your name and email to manage your account and send account messages. We use lesson progress, assessment results, and attendance to track learning and issue certificates.</p>
    <h2>Who handles your information</h2>
    <p>Authorised staff use the information needed for their work. Hosting, database, email, file, and meeting providers process information when delivering their respective services. We keep records for account support, course delivery, security, and legal or accounting needs, then delete or anonymise them when no longer needed.</p>
    <h2>Your choices and rights</h2>
    <p>Under India’s Digital Personal Data Protection Act, 2023, you may have rights to access a summary of your data, request correction or erasure, withdraw consent, raise a grievance, or nominate someone to act for you. Email <a href={`mailto:${email}`}>{email}</a> to exercise a right or raise a privacy concern. We may ask you to verify your identity. Information needed under applicable law may be retained.</p>
  </> },
  refunds: { title: 'Refund and cancellation policy', body: <>
    <p className="notice"><strong>[DRAFT – Worxana to confirm]</strong></p>
    <p>If you placed an order and haven’t paid, request cancellation from the order page. If you already transferred money, send Worxana the order number and bank reference so staff can check the payment before closing the order.</p>
    <p>Under the proposed policy, Worxana reviews duplicate payments and verified charges for access it could not provide. Once course access has been provided, refunds are reviewed individually. Your rights under applicable law still apply.</p>
    <p>For a refund request, email <a href={`mailto:${email}`}>{email}</a> with the order number, amount, and reason. Worxana will confirm the outcome after checking the bank statement.</p>
  </> },
  contact: { title: 'Contact Worxana', body: <>
    <p>Contact us for help with training, account access, orders, or privacy requests.</p>
    <address>
      <p><strong>Worxana Technologies</strong><br />Ground Floor, 3-29-13/24/A, Krishna Nagar<br />Guntur, Andhra Pradesh 522006</p>
      <p><a href="tel:+919502649393">+91 95026 49393</a><br /><a href={`mailto:${email}`}>{email}</a></p>
    </address>
  </> },
}

export function generateStaticParams() {
  return Object.keys(pages).map(policy => ({ policy }))
}

export async function generateMetadata({ params }) {
  const { policy } = await params
  return Object.hasOwn(pages, policy) ? { title: `${pages[policy].title} | Worxana Learning Centre` } : {}
}

export default async function PolicyPage({ params }) {
  const { policy } = await params
  if (!Object.hasOwn(pages, policy)) notFound()
  return <main id="main" className="shell workspace-page">
    <article className="panel policy-page"><h1>{pages[policy].title}</h1>{pages[policy].body}</article>
  </main>
}
