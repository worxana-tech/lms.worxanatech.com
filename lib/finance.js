import { isIsoDate } from './dates.js'
import { orderStatus, parseInr } from './money.js'

export function financeFilters(query) {
  const field = (name, length) => typeof query[name] === 'string' ? query[name].trim().slice(0, length) : ''
  const candidate = field('candidate', 254)
  const course = field('course', 80)
  const from = field('from', 30)
  const to = field('to', 30)
  const status = field('status', 20)
  const amount = field('amount', 20)
  const reference = field('reference', 80)
  const validCourse = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(course)
  const parsedAmount = parseInr(amount)
  return {
    values: { candidate, course: validCourse ? course : '', from, to, status: Object.hasOwn(orderStatus, status) ? status : '', amount, reference },
    args: { candidate: candidate || null, course: validCourse ? course : null, from_date: isIsoDate(from) ? from : null,
      to_date: isIsoDate(to) ? to : null, stage: Object.hasOwn(orderStatus, status) ? status : null,
      amount: parsedAmount, reference: reference || null },
    invalid: Boolean((course && !validCourse) || (from && !isIsoDate(from)) || (to && !isIsoDate(to)) ||
      (from && to && from > to) || (amount && parsedAmount === null)),
  }
}

export function csvCell(value) {
  const text = String(value ?? '').replaceAll('\u0000', '')
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
