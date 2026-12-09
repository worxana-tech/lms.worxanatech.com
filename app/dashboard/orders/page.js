import Link from 'next/link'
import { requireLearnerSession } from '../../../lib/course-access'
import { formatInr, orderStatus } from '../../../lib/money'

export default async function OrdersPage({ searchParams }) {
  const { client, user } = await requireLearnerSession()
  const { data: profile } = await client.from('profiles').select('role').eq('id', user.id).single()
  const finance = profile?.role === 'super_admin'
  const query = await searchParams
  const status = typeof query.status === 'string' && Object.hasOwn(orderStatus, query.status) ? query.status : ''
  let orders = client.from('course_orders').select('id,status,amount_paise,refunded_paise,placed_at,courses(title)')
    .order('placed_at', { ascending: false }).limit(100)
  if (status) orders = orders.eq('status', status)
  const { data, error } = await orders
  return <main id="main" className="shell">
    <p><Link href="/dashboard">My account</Link></p>
    <h1>{finance ? 'Payments and approvals' : 'My orders'}</h1>
    <div className="account-links">
      <Link href="/dashboard/orders">All stages</Link>
      {Object.entries(orderStatus).map(([value, label]) =>
        <Link key={value} href={`/dashboard/orders?status=${value}`}>{label}</Link>)}
      {finance && <a href="/dashboard/orders/export">Download bank ledger CSV</a>}
    </div>
    {error ? <p className="notice">Orders could not be loaded.</p> :
      data.length ? <ul>{data.map(order => <li key={order.id}>
        <h2><Link href={`/dashboard/orders/${order.id}`}>{order.courses?.title || 'Course order'}</Link></h2>
        <p>{orderStatus[order.status]} · {formatInr(order.amount_paise)}</p>
        {order.refunded_paise > 0 && <p>Refunded {formatInr(order.refunded_paise)}</p>}
      </li>)}</ul> : <p className="notice">No orders at this stage.</p>}
  </main>
}
