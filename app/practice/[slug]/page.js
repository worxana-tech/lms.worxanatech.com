import { platformSettings } from '../../../lib/platform-settings'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { practiceCases } from '../../../lib/practice-cases'
import { CaseArt } from '../case-art'
import { CaseQuestion } from './case-question'

export const dynamicParams = false
export function generateStaticParams() {
  return practiceCases.map(({ slug }) => ({ slug }))
}
export async function generateMetadata({ params }) {
  const { brand } = await platformSettings()
  const { slug } = await params
  const item = practiceCases.find(entry => entry.slug === slug)
  return item ? { title: `${item.title} | ${brand.short} Practice Desk`, description: item.summary } : {}
}
export default async function PracticeCase({ params }) {
  const { slug } = await params
  const index = practiceCases.findIndex(item => item.slug === slug)
  if (index === -1) notFound()
  const item = practiceCases[index]
  return <main id="main" className="shell case-page">
    <Link className="back-link" href="/practice">← All practice cases</Link>
    <div className="case-workspace">
      <section className="case-brief">
        <CaseArt slug={slug} />
        <p className="case-topic">{item.topic}</p>
        <h1>{item.title}</h1>
        <p>{item.situation}</p>
      </section>
      <CaseQuestion key={slug} item={item} next={practiceCases[index + 1] ?? null} />
    </div>
    <p className="case-footnote">Free, ungraded practice. <Link href="/catalogue">Explore the course catalogue</Link></p>
  </main>
}
