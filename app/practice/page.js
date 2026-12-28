import { Suspense } from 'react'
import Link from 'next/link'
import { createClient } from '@supabase/supabase-js'
import { supabaseConnection } from '../../lib/transport'
import { accountPath } from '../../lib/account-navigation'
import { getAccountSession } from '../../lib/course-access'
import { PageLoading } from '../page-loading'
import { CaseLibrary } from './case-library'
import '../practice.css'

export const dynamic = 'force-dynamic'

// Free practice sets: titles, topics and question counts only. Questions open after signing in.
async function freeSets() {
  const connection = supabaseConnection()
  if (!connection) return []
  try {
    const db = createClient(connection.url, connection.key, { auth: { persistSession: false } })
    const { data, error } = await db.rpc('public_practice_sets').abortSignal(AbortSignal.timeout(5000))
    return !error && Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

export const metadata = { title: 'Practice', description: 'Free ServiceNow practice cases and question sets. Pick one and get feedback on your answers.' }

// The shape sits in the page: a loading file here would also cover the cases and turn an unknown case’s 404 into a 200.
export default function Practice() {
  return <Suspense fallback={<PageLoading label="Loading practice…" shape="catalogue" />}><PracticeContent /></Suspense>
}

async function PracticeContent() {
  const [sets, session] = await Promise.all([freeSets(), getAccountSession()])
  const signedIn = Boolean(session.user)
  return <main id="main" className="shell workspace-page practice-page practice-public">
    <h1 className="sr-only">Practice</h1>
    {sets.length > 0 && <section className="practice-public-sets" aria-labelledby="sets-title">
      <div className="library-heading">
        <h2 id="sets-title">Free practice sets</h2>
        <p>Answer questions, see what you missed and try again. Practice never counts toward a grade.</p>
      </div>
      <ul className="practice-public-list">{sets.map(set => {
        const href = '/dashboard/practice/' + set.id
        return <li key={set.id}>
          <span>{set.topic}</span>
          <strong>{set.title}</strong>
          <span>{set.question_count} {Number(set.question_count) === 1 ? 'question' : 'questions'}</span>
          <Link className="button secondary" href={signedIn ? href : accountPath({ next: href })}>{signedIn ? 'Practise' : 'Sign in to practise'}</Link>
        </li>
      })}</ul>
    </section>}
    <CaseLibrary />
  </main>
}
