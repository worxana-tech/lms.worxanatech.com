'use server'

import { redirect, notFound } from 'next/navigation'
import { isRecordId, requireSuperAdmin } from '../../../lib/course-access'

export async function markDriveSharingRemoved(learner, recording, ended) {
  if (!isRecordId(learner) || !/^[0-9a-f]{64}$/.test(recording) || !Number.isFinite(Date.parse(ended))) notFound()
  const { client } = await requireSuperAdmin(true)
  const { error } = await client.rpc('mark_drive_sharing_removed', { learner, recording, ended })
  const status = error?.code === '22023' ? 'stale' : error ? 'error' : 'saved'
  redirect(`/dashboard/drive-sharing?status=${status}`)
}
