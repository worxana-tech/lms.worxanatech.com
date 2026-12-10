import Link from 'next/link'
import { practiceCases } from '../../lib/practice-cases'
import { CaseArt } from './case-art'

export function CaseLibrary() {
  return <section id="practice" className="case-library" aria-labelledby="practice-title">
    <div className="library-heading">
      <h2 id="practice-title">The practice desk</h2>
      <p>Pick a case. Get feedback on your decision. No sign-in needed.</p>
    </div>
    <div className="case-grid">{practiceCases.map(item =>
      <Link className="case-card" href={`/practice/${item.slug}`} key={item.slug}>
        <CaseArt slug={item.slug} />
        <div className="case-card-body">
          <p className="case-topic">{item.topic}</p>
          <h3>{item.title}</h3>
          <p>{item.summary}</p>
          <span className="case-link">Open case <span aria-hidden="true">→</span></span>
        </div>
      </Link>
    )}</div>
  </section>
}
