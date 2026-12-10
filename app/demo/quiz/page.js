import Link from 'next/link'
import { notFound } from 'next/navigation'
import { demoModeEnabled } from '../../../lib/demo-courses'
import { WordQuizImport } from '../../dashboard/courses/[course]/quiz/word-import'
import { previewDemoQuiz, importDemoQuiz } from './actions'

export const dynamic = 'force-dynamic'

export default function DemoQuiz() {
  if (!demoModeEnabled()) notFound()
  return <main id="main" className="shell workspace-page">
    <Link href="/demo/roles/admin">← Admin dashboard</Link>
    <h1>Manage assessment</h1>
    <p>ServiceNow Platform Essentials · Demo course</p>
    <p className="notice">Demo preview. Imported questions are shown here for this session.</p>
    <WordQuizImport course="demo" published={false} demoPreview={previewDemoQuiz} demoImport={importDemoQuiz} />
  </main>
}
