import { platformSettings } from '../../lib/platform-settings'
import { notFound } from 'next/navigation'

async function policyPages() {
  const { brand, support_email: email, support_phone: phone, support_address: address } = await platformSettings()
  return {
    terms: { title: 'Terms and conditions', description: `The rules for training with ${brand.organisation}: accounts, how long access lasts, orders, coupons and payment.`, body: <>
      <p>{brand.organisation} provides online training through the {brand.full}. Keep your account details up to date and protect your sign-in information. Course materials are for your own learning. Ask us before sharing recordings, downloads, or access with someone else.</p>
      <h2>Access periods</h2>
      <p>Course access normally lasts one year from enrolment approval. A course may show a different period. Special lessons can be purchased separately and end on their stated date or when course access ends, whichever comes first. Once access ends, an eligible learner can make a new purchase at the price shown for their account.</p>
      <h2>Orders and coupons</h2>
      <p>Review the price, discount, applicable tax, and total on your order before you pay. Pay the business UPI ID shown by {brand.short} and share the bank reference and order number so we can verify the transfer. Access follows approval. Coupon availability depends on the eligible products, dates, and usage limits.</p>
      <p>For help with an order, contact {brand.short} at <a href={`mailto:${email}`}>{email}</a>.</p>
    </> },
    privacy: { title: 'Privacy policy', description: `What ${brand.organisation} records about learners, who handles it, and how to see, correct or erase your information.`, body: <>
      <p>{brand.organisation} uses account, enrolment, payment reference, and learning records to run the {brand.product || brand.short}. We use your name and email to manage your account and send account messages. We use lesson progress, assessment results, and attendance to track learning and issue certificates.</p>
      <h2>Who handles your information</h2>
      <p>Authorised staff use the information needed for their work. Hosting, database, email, file, and meeting providers process information when delivering their respective services. We keep records for account support, course delivery, security, and legal or accounting needs, then delete or anonymise them when no longer needed.</p>
      <h2>Your choices and rights</h2>
      <p>Under India’s Digital Personal Data Protection Act, 2023, you may have rights to access a summary of your data, request correction or erasure, withdraw consent, raise a grievance, or nominate someone to act for you. Email <a href={`mailto:${email}`}>{email}</a> to exercise a right or raise a privacy concern. We may ask you to verify your identity. Information needed under applicable law may be retained.</p>
    </> },
    contact: { title: 'Contact ' + brand.short, description: `Email, phone and postal address of ${brand.organisation} for help with training, accounts, orders and privacy.`, body: <>
      <p>Contact us for help with training, account access, orders, or privacy requests.</p>
      <address>
        <p><strong>{brand.organisation}</strong>{address && <><br /><span className="postal-address">{address}</span></>}</p>
        <p>{phone && <><a href={'tel:' + phone.replace(/[^+0-9]/g, '')}>{phone}</a><br /></>}<a href={`mailto:${email}`}>{email}</a></p>
      </address>
    </> },
  }
}

export const dynamicParams = false

export function generateStaticParams() {
  return ['terms', 'privacy', 'contact'].map(policy => ({ policy }))
}

export async function generateMetadata({ params }) {
  const { policy } = await params
  const pages = await policyPages()
  return Object.hasOwn(pages, policy) ? { title: pages[policy].title, description: pages[policy].description } : {}
}

export default async function PolicyPage({ params }) {
  const { policy } = await params
  const pages = await policyPages()
  if (!Object.hasOwn(pages, policy)) notFound()
  return <main id="main" className="shell workspace-page">
    <article className="panel policy-page"><h1>{pages[policy].title}</h1>{pages[policy].body}</article>
  </main>
}
