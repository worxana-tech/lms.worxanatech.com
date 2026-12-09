import { notFound, redirect } from 'next/navigation'
import { demoModeEnabled } from '../../../lib/demo-courses'

export const dynamic = 'force-dynamic'

export default function RolePreviews() {
  if (!demoModeEnabled()) notFound()
  redirect('/demo/roles/learner')
}
