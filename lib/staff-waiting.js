// Everything waiting for staff, in one list. The Overview and the bell both use it.
const counted = { count: 'exact', head: true }

const queues = [
  { key: 'payments', label: 'Payments to approve', action: 'Review payments', href: '/dashboard/orders?status=paid', owner: true,
    count: client => client.from('course_orders').select('id', counted).eq('status', 'paid') },
  { key: 'cancellations', label: 'Cancellation requests', action: 'Review requests', href: '/dashboard/orders?status=pending', owner: true,
    count: client => cancellations(client, counted) },
  { key: 'answers', label: 'Written answers to mark', action: 'Mark answers', href: '/dashboard/marking',
    count: client => client.rpc('staff_grading_queue', {}, counted) },
  { key: 'certificates', label: 'Certificate requests', action: 'Review requests', href: '/dashboard/certificate-requests',
    count: client => client.from('certificate_requests').select('id', counted).eq('status', 'pending') },
  { key: 'drive', label: 'Drive access to remove', action: 'Remove access', href: '/dashboard/drive-sharing', owner: true,
    count: client => client.rpc('drive_sharing_to_remove', {}, counted) },
]

function cancellations(client, options) {
  return client.from('course_orders').select('id', options).eq('status', 'pending').not('cancellation_requested_at', 'is', null)
}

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
  // The payments page cannot filter by cancellation, so a single request opens directly.
  const single = rows.find(row => row.key === 'cancellations' && row.count === 1)
  if (single) {
    const { data } = await cancellations(client).limit(1)
    if (data?.[0]) single.href = '/dashboard/orders/' + data[0].id
  }
  return { rows, failed, total: rows.reduce((sum, row) => sum + row.count, 0), checkedAt,
    unavailable: failed.length === asked.length }
}
