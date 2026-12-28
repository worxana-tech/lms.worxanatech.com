import { PageHeading } from '../heading'
import { DateField } from '../../date-field'
import { Suspense } from 'react'
import { PageLoading } from '../../page-loading'
import Form from 'next/form'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAccountSession, requireLearnerSession } from '../../../lib/course-access'
import { formatInr, orderDisplayStatus, orderStatus, underpaymentBalance, overpaymentBalance } from '../../../lib/money'
import { CANCELLATION, financeFilters, financeOrders, financeSummary, resolveSearch } from '../../../lib/finance'
import { dateTimeInIndia } from '../../../lib/dates'
import { pageNumber, paginationLink } from '../../../lib/paging'
import { Paging } from '../paging'
import { Icon } from '../../icons'

export async function generateMetadata() {
  const { role } = await getAccountSession()
  return { title: role === 'learner' ? 'My orders' : role === 'super_admin' ? 'Payments' : 'Page not found' }
}

const stages = [['', 'All'], ['paid', 'To approve'], ['pending', 'Waiting for payment'], ['approved', 'Approved'], ['failed', 'Failed'], [CANCELLATION, 'Cancellation requests']]
const otherStages = [['refunded', 'Refunded'], ['cancelled', 'Cancelled']]
const searchedIn = {
  person: 'Showing orders where the learner’s name or email contains',
  reference: 'Showing orders where the order number or bank reference contains',
  nothing: 'No name, email, order number or bank reference here contains',
}

function StageLinks({ list, values }) {
  return list.map(([value, label]) => <Link key={label} prefetch={false} href={paginationLink('/dashboard/orders', { ...values, status: value }, 1)}
    aria-current={values.status === value ? 'page' : undefined}>{label}</Link>)
}

function FinanceFilters({ values, courses, searched, tooMany }) {
  const text = values.search || values.candidate || values.reference
  const kind = searched || (values.candidate ? 'person' : 'reference')
  const stage = otherStages.find(([value]) => value === values.status)?.[1]
  const active = [
    values.course && 'Course: ' + (courses?.find(course => course.id === values.course)?.title ?? 'selected course'),
    values.from && 'From ' + values.from, values.to && 'To ' + values.to, values.amount && 'Amount ₹' + values.amount, stage,
  ].filter(Boolean)
  return <>
    <nav className="quiz-tabs" aria-label="Order stage"><StageLinks list={stages} values={values} /></nav>
    <Form prefetch={false} action="/dashboard/orders" className="panel payment-search">
      {values.status && <input type="hidden" name="status" value={values.status} />}
      {values.candidate && values.reference && <input type="hidden" name="reference" value={values.reference} />}
      <div className="payment-search-line">
        <input type="search" name="search" maxLength={254} defaultValue={text} aria-label="Search by name, email, order number or bank reference"
          placeholder="Name, email, order number or bank reference" />
        <button className="button">Search</button>
      </div>
      <details className="finance-advanced" open={active.length > 0}>
        <summary>More filters</summary>
        <div className="finance-advanced-grid">
          <label>Course<select name="course" defaultValue={values.course}>
            <option value="">All courses</option>
            {courses?.map(course => <option value={course.id} key={course.id}>{course.title}</option>)}
          </select></label>
          <DateField label="Activity date from (IST)" name="from" defaultValue={values.from} />
          <DateField label="Activity date to (IST)" name="to" defaultValue={values.to} />
          <label>Order amount in INR<input name="amount" type="number" min="0" step="0.01" defaultValue={values.amount} /></label>
        </div>
        <nav className="quiz-tabs" aria-label="Other order stages"><StageLinks list={otherStages} values={values} /></nav>
        <button className="button secondary">Apply filters</button>
      </details>
    </Form>
    {(text || active.length > 0) && <p className="payment-active" role="status">
      {text && <span>{searchedIn[kind]} “{text}”.</span>}
      {tooMany && <span>Only the first 100 are listed. Type more of it to see the right one, with totals.</span>}
      {active.length > 0 && <span>{active.join(' · ')}</span>}
      <Link href="/dashboard/orders">Clear</Link>
    </p>}
  </>
}

function StatusFilter({ value }) {
  return <label>Order stage<select name="status" defaultValue={value}>
    <option value="">All stages</option>
    {Object.entries(orderStatus).map(([status, label]) => <option value={status} key={status}>{label}</option>)}
  </select></label>
}

function FinanceSummary({ report }) {
  if (report.error || !report.data) return <p className="notice">Finance totals could not be loaded.</p>
  const { gross, refunds, successful, pending, failed, cancelled, courses, days, items = [] } = report.data
  return <section aria-labelledby="finance-totals">
    <h2 id="finance-totals">Collections for matching orders</h2>
    <p className="hint">Collections and refunds use the transaction date on the bank statement.</p>
    <dl className="workspace-metrics">
      <div><dt>Gross collections</dt><dd>{formatInr(gross)}</dd></div>
      <div><dt>Refunds</dt><dd>{formatInr(refunds)}</dd></div>
      <div><dt>Net collections</dt><dd>{formatInr(gross - refunds)}</dd></div>
    </dl>
    <p>{successful} paid · {pending} pending · {failed} failed · {cancelled} cancelled</p>
    <div className="workspace-columns">
      <details className="panel"><summary>Collections by course</summary>
        {courses.length ? <ul>{courses.map(row => <li key={row.course_id}>{row.course_title} · {formatInr(row.gross ?? 0)} received · {formatInr(row.refunds ?? 0)} refunded</li>)}</ul> : <p>No collections in this selection.</p>}
      </details>
      <details className="panel"><summary>Latest 30 transaction dates (IST)</summary>
        {days.length ? <ul>{days.map(row => <li key={row.day}>{row.day} · {formatInr(row.gross ?? 0)} received · {formatInr(row.refunds ?? 0)} refunded</li>)}</ul> : <p>No transactions in this selection.</p>}
      </details>
      {items.length > 0 && <details className="panel"><summary>Collections by purchase</summary>
        <ul>{items.map(row => <li key={`${row.course_id}:${row.lesson_id ?? 'course'}:${row.item_title}`}>
          {row.lesson_id ? `Special lesson · ${row.item_title} (${row.course_title})` : `Course · ${row.item_title}`}
          {' · '}{formatInr(row.gross ?? 0)} received · {formatInr(row.refunds ?? 0)} refunded</li>)}</ul>
      </details>}
    </div>
  </section>
}

export default async function OrdersPage({ searchParams }) {
  const { client, role, user } = await requireLearnerSession()
  const finance = role === 'super_admin'
  if (!finance && role !== 'learner') notFound()
  return <Suspense fallback={<PageLoading label="Loading orders…" workspace />}>
    <OrdersContent client={client} user={user} finance={finance} query={await searchParams} />
  </Suspense>
}

async function OrdersContent({ client, user, finance, query }) {
  const page = pageNumber(query.page)
  const offset = (page - 1) * 25
  const read = financeFilters(query)
  const matching = finance ? await resolveSearch(client, read) : read
  const { searched, cancelling, tooMany } = matching
  // A learner has the stage filter only; the staff filters mean nothing here.
  const values = finance ? read.values : { status: Object.hasOwn(orderStatus, read.values.status) ? read.values.status : '' }
  const { invalid } = read
  let orders = finance ? financeOrders(client, matching)
    : client.from('course_orders').select('id,lesson_id,item_title,status,amount_paise,received_paise,refunded_paise,placed_at,paid_at,payment_due_at,cancellation_requested_at,courses(title)').eq('learner_id', user.id)
  if (!finance && values.status) orders = orders.eq('status', values.status)
  const [records, report, courses, total] = await Promise.all([
    finance && invalid ? { data: [] } : orders.order('placed_at', { ascending: false }).order('id').range(offset, offset + 25),
    finance && !invalid && !cancelling && !tooMany ? financeSummary(client, matching) : null,
    finance ? client.from('courses').select('id,title').order('title').order('id') : null,
    finance ? null : client.from('course_orders').select('id', { count: 'exact', head: true }).eq('learner_id', user.id),
  ])
  // Learners only see the stage filter once they have enough orders for it to help.
  const filtered = finance ? Object.values(values).some(Boolean) || page > 1 : total?.count > 0
  const showFilters = !finance && (Boolean(values.status) || (total?.count ?? 0) >= 6)
  return <main id="main" className="shell workspace-page orders-page">
    <PageHeading section={finance ? "Payments" : "Learning"} title={finance ? "Payments and approvals" : "My orders"}
      description={finance ? "Check payments and approve course access." : "Track payments and download invoices."} />
    {finance && <FinanceFilters values={values} courses={courses.data} searched={searched} tooMany={tooMany} />}
    {showFilters && <Form prefetch={false} action="/dashboard/orders" className="panel staff-filter">
      <StatusFilter value={values.status} />
      <div className="filter-buttons"><button className="button">Apply filters</button>
        <Link className="button secondary" href="/dashboard/orders">Clear filters</Link></div>
    </Form>}
    {finance && invalid && <p className="notice" role="status">Check the course, dates or amount and try again.</p>}
    {records.error ? <p className="notice">Orders could not be loaded.</p> :
      records.data.length ? <ul className="record-list">{records.data.slice(0, 25).map(order => {
        const balance = underpaymentBalance(order)
        const excess = overpaymentBalance(order)
        return <li key={order.id} className="order-row" data-status={order.status}>
          <span className="order-icon" aria-hidden="true"><Icon name={order.lesson_id ? 'play' : 'book'} /></span>
          <h2><Link className="stretched-link" href={`/dashboard/orders/${order.id}`}>{order.item_title || order.course_title || order.courses?.title || 'Course order'}</Link></h2>
          {order.lesson_id && <p>Special lesson in {order.course_title || order.courses?.title}</p>}
          {finance && <p>{order.learner_name || order.learner_email}{order.learner_name && order.learner_email && <> · {order.learner_email}</>}</p>}
          <p>{orderDisplayStatus(order)} · {formatInr(order.amount_paise)} · {dateTimeInIndia(order.placed_at)} IST</p>
          {balance > 0 && <p>Outstanding balance {formatInr(balance)}</p>}
          {excess > 0 && <p>Excess received {formatInr(excess)}</p>}
          {order.refunded_paise > 0 && <p>Refunded {formatInr(order.refunded_paise)}</p>}
          {order.paid_at && <p><a className="order-invoice" href={`/dashboard/orders/${order.id}/invoice`} download><Icon name="download" />Invoice PDF</a></p>}
        </li>
      })}</ul> : !(finance && invalid) && (filtered ? <p className="notice">No orders match these filters <Link href="/dashboard/orders">Clear filters</Link></p>
        : <div className="cert-empty orders-empty">
          <span className="cert-empty-badge" aria-hidden="true"><Icon name="wallet" /></span>
          <div><p>No orders yet</p>
            <Link className="button secondary" href={finance ? "/dashboard/courses" : "/catalogue"}>Browse courses</Link></div>
        </div>)}
    <Paging path="/dashboard/orders" filters={values} page={page} hasMore={(records.data?.length ?? 0) > 25} />
    {finance && !invalid && !cancelling && !tooMany && <details className="panel finance-details">
      <summary>Collection totals and export</summary>
      <FinanceSummary report={report} />
      <p><a href={paginationLink('/dashboard/orders/export', values, 1)}>Download filtered bank ledger CSV</a></p>
    </details>}
  </main>
}
