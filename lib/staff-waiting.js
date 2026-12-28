import { CANCELLATION } from './finance.js'

// Everything waiting for staff, in one list. The Overview and the bell both use it.
const counted = { count: 'exact', head: true }

const queues = [
  { key: 'payments', label: 'Payments to approve', action: 'Review payments', href: '/dashboard/orders?status=paid', owner: true,
    count: client => client.from('course_orders').select('id', counted).eq('status', 'paid') },
  { key: 'cancellations', label: 'Cancellation requests', action: 'Review requests', href: '/dashboard/orders?status=' + CANCELLATION, owner: true,
    count: client => client.from('course_orders').select('id', counted).eq('status', 'pending').not('cancellation_requested_at', 'is', null) },
  { key: 'answers', label: 'Written answers to mark', action: 'Mark answers', href: '/dashboard/marking',
    count: client => client.rpc('staff_grading_queue', {}, counted) },
  // A quiz with a future date releases by itself, so nobody has to act on it.
  { key: 'results', label: 'Quiz results to release', action: 'Review results', href: '/dashboard/marking#results-to-release',
    count: client => heldQuizzes(client, 'id,quiz_attempts!inner(id)', counted).is('results_release_at', null) },
  { key: 'certificates', label: 'Certificate requests', action: 'Review requests', href: '/dashboard/certificate-requests',
    count: client => client.from('certificate_requests').select('id', counted).eq('status', 'pending') },
  { key: 'drive', label: 'Drive access to remove', action: 'Remove access', href: '/dashboard/drive-sharing', owner: true,
    count: client => client.rpc('drive_sharing_to_remove', {}, counted) },
]

export async function staffWaiting(client, role) {
  const asked = queues.filter(queue => !queue.owner || role === 'super_admin')
  const checkedAt = Date.now()
  const results = await Promise.all(asked.map(async queue => {
    try {
      const { count, error } = await queue.count(client)
      // A missing count header arrives as null with no error. That is a failure, not zero.
      return error || !Number.isInteger(count) ? null : count
    } catch { return null }
  }))
  const rows = []
  const failed = []
  asked.forEach(({ key, label, action, href }, index) => {
    if (results[index] === null) failed.push(label)
    else if (results[index] > 0) rows.push({ key, label, action, href, count: results[index] })
  })
  return { rows, failed, total: rows.reduce((sum, row) => sum + row.count, 0), checkedAt,
    unavailable: failed.length === asked.length }
}

// Quizzes that hold results until staff release them and that someone has already taken. Practice sets have no course.
// The inner join keeps quizzes with an attempt; the attempts themselves are never read.
export function heldQuizzes(client, columns, options) {
  return client.from('course_quizzes').select(columns, options).eq('result_timing', 'release').not('course_id', 'is', null)
}
