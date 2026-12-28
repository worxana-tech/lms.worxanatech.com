import { isIsoDate } from './dates.js'
import { orderStatus, parseInr } from './money.js'

// Orders still waiting for payment where the learner asked to cancel. The database has no such stage: it is pending plus a request.
export const CANCELLATION = 'cancellation'

export function financeFilters(query) {
  const field = (name, length) => typeof query[name] === 'string' ? query[name].trim().slice(0, length) : ''
  const search = field('search', 254)
  const candidate = search ? '' : field('candidate', 254)
  const course = field('course', 80)
  const from = field('from', 30)
  const to = field('to', 30)
  const status = field('status', 20)
  const amount = field('amount', 20)
  const reference = search ? '' : field('reference', 80)
  const cancelling = status === CANCELLATION
  const stage = Object.hasOwn(orderStatus, status) ? status : ''
  const validCourse = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(course)
  const parsedAmount = parseInr(amount)
  return {
    values: { search, candidate, course: validCourse ? course : '', from, to, status: cancelling ? CANCELLATION : stage, amount, reference },
    args: { candidate: candidate || null, course: validCourse ? course : null, from_date: isIsoDate(from) ? from : null,
      to_date: isIsoDate(to) ? to : null, stage: cancelling ? 'pending' : stage || null,
      amount: parsedAmount, reference: reference || null },
    cancelling,
    invalid: Boolean((course && !validCourse) || (from && !isIsoDate(from)) || (to && !isIsoDate(to)) ||
      (from && to && from > to) || (amount && parsedAmount === null)),
  }
}

const MOST_MATCHES = 100

export function financeOrders(client, { args, cancelling, ids }) {
  let orders = client.rpc('finance_checkout_orders', args)
  if (ids) orders = orders.in('id', ids)
  return cancelling ? orders.not('cancellation_requested_at', 'is', null) : orders
}

export function financeLedger(client, { args, ids }) {
  const ledger = client.rpc('finance_checkout_ledger', args)
  return ids ? ledger.in('order_id', ids) : ledger
}

// The order number on screen is the start of the order id, so it covers a range of ids.
export function orderIdRange(text) {
  const digits = text.replace(/-/g, '').toLowerCase()
  if (!/^[0-9a-f]{4,32}$/.test(digits)) return null
  const id = fill => digits.padEnd(32, fill).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
  return [id('0'), id('f')]
}

// finance_orders() matches every order with a bank entry when it is given a reference, so the matching orders are found here
// and the database function is never given one.
async function byReference(client, filters, typed) {
  const text = typed.replace(/^#\s*/, '').slice(0, 80)
  const range = orderIdRange(text)
  const [events, orders] = await Promise.all([
    client.from('bank_payment_events').select('order_id')
      .ilike('reference', '%' + text.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_') + '%').order('order_id').limit(1000),
    range ? client.from('course_orders').select('id').gte('id', range[0]).lte('id', range[1]).limit(MOST_MATCHES + 1) : { data: [] },
  ])
  const all = [...new Set([...(orders.data ?? []).map(row => row.id), ...(events.data ?? []).map(row => row.order_id)])]
  return { ...filters, args: { ...filters.args, reference: null }, ids: all.slice(0, MOST_MATCHES),
    tooMany: all.length > MOST_MATCHES || events.data?.length === 1000, failed: Boolean(events.error || orders.error), searched: 'reference' }
}

// One search box, two kinds of match. The likelier kind is used if it finds an order, otherwise the other one.
export async function resolveSearch(client, filters) {
  const { search, reference } = filters.values
  if (filters.invalid || !(search || reference)) return filters
  if (!search) return byReference(client, filters, reference)
  const person = { ...filters, args: { ...filters.args, candidate: search }, searched: 'person' }
  const order = await byReference(client, filters, search)
  const kinds = /\d/.test(search) && !/[@\s]/.test(search) ? [order, person] : [person, order]
  const found = await Promise.all(kinds.map(kind => kind.ids?.length === 0 ? { data: [] } : financeOrders(client, kind).select('id').limit(1)))
  const index = found.findIndex(answer => answer.data?.length)
  return index < 0 ? { ...kinds[0], searched: 'nothing' } : kinds[index]
}

// Collections for the matching orders, in the shape finance_checkout_summary() returns.
export async function financeSummary(client, filters) {
  if (!filters.ids) return client.rpc('finance_checkout_summary', filters.args)
  const [ledger, orders] = await Promise.all([financeLedger(client, filters), financeOrders(client, filters).select('id,status')])
  if (ledger.error || orders.error || ledger.data.length >= 1000) return { data: null, error: ledger.error ?? orders.error ?? 'too many' }
  const sum = (rows, kind) => rows.filter(row => row.kind === kind).reduce((total, row) => total + row.amount_paise, 0)
  const grouped = (key, describe) => [...new Set(ledger.data.map(key))]
    .map(value => ledger.data.filter(row => key(row) === value))
    .map(rows => ({ ...describe(rows[0]), gross: sum(rows, 'payment'), refunds: sum(rows, 'refund') }))
  const count = status => orders.data.filter(order => order.status === status).length
  return { data: {
    gross: sum(ledger.data, 'payment'), refunds: sum(ledger.data, 'refund'),
    successful: new Set(ledger.data.filter(row => row.kind === 'payment').map(row => row.order_id)).size,
    pending: count('pending'), failed: count('failed'), cancelled: count('cancelled'),
    courses: grouped(row => row.course_id, ({ course_id, course_title }) => ({ course_id, course_title })),
    days: grouped(row => row.occurred_on, row => ({ day: row.occurred_on })).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 30),
    items: grouped(row => [row.course_id, row.lesson_id, row.item_title].join(), ({ course_id, course_title, lesson_id, item_title }) => ({ course_id, course_title, lesson_id, item_title })),
  } }
}

export function csvCell(value) {
  const text = String(value ?? '').replaceAll('\u0000', '')
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
