'use server'

import { redirect } from 'next/navigation'
import { isRecordId, requireSuperAdmin } from '../../../lib/course-access'
import { isIsoDate } from '../../../lib/dates'
import { parseInr } from '../../../lib/money'
import { commerceUrl } from './links'

const read = (form, name) => String(form.get(name) ?? '').trim()

function asIst(value) {
  return isIsoDate(value.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? `${value}:00+05:30`
    : null
}

const problem = (field, error) => ({ field, error })

export async function savePaymentWindow(form) {
  const { client } = await requireSuperAdmin(true)
  const hours = Number(read(form, 'hours'))
  const reason = read(form, 'reason')
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) return problem('hours', 'Enter whole hours, from 1 to 720.')
  if (!reason || reason.length > 500) return problem('reason', 'Write a reason of up to 500 characters.')
  const { error } = await client.rpc('set_payment_window', { hours, reason })
  if (error) return problem(null, 'The payment window could not be saved. Try again in a moment.')
  redirect(commerceUrl({ view: 'settings', status: 'saved' }))
}

// The first thing wrong with a coupon, in the order the form asks for it.
function couponProblem({ code, discount_kind, discount_value, scope, course_ids, lesson_ids, valid_from, valid_to, total_limit, learner_limit, email, reason }) {
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) return problem('code', 'Use 3 to 32 letters, numbers or hyphens, starting with a letter or number.')
  if (!['percent', 'fixed'].includes(discount_kind)) return problem('kind', 'Choose a discount type.')
  if (!discount_value) return problem('value', 'Enter a discount above 0, with up to 2 decimals.')
  if (discount_kind === 'percent' && discount_value > 10000) return problem('value', 'A percentage cannot be more than 100.')
  if (!['all', 'courses', 'lessons'].includes(scope)) return problem('scope', 'Choose what the coupon applies to.')
  if (scope === 'courses' && !course_ids.length) return problem('courses', 'Select at least one course.')
  if (scope === 'lessons' && !lesson_ids.length) return problem('lessons', 'Select at least one special lesson.')
  const products = [...course_ids, ...lesson_ids]
  if (products.length > 100 || !products.every(isRecordId)) return problem(scope, 'Select up to 100 from this list.')
  if (!valid_from) return problem('from', 'Enter a date and time.')
  if (!valid_to) return problem('until', 'Enter a date and time.')
  if (valid_to <= valid_from) return problem('until', 'The end must be after the start.')
  if (!Number.isInteger(total_limit) || total_limit < 1 || total_limit > 100000) return problem('total', 'Enter a whole number from 1 to 100000.')
  if (!Number.isInteger(learner_limit) || learner_limit < 1) return problem('perLearner', 'Enter a whole number of 1 or more.')
  if (learner_limit > total_limit) return problem('perLearner', 'This cannot be more than the total uses.')
  if (email.length > 254) return problem('email', 'This email address is too long.')
  if (!reason || reason.length > 500) return problem('reason', 'Write a reason of up to 500 characters.')
}

export async function saveCoupon(coupon, form) {
  const { client } = await requireSuperAdmin(true)
  if (coupon && !isRecordId(coupon)) return problem(null, 'This coupon could not be found.')
  const scope = read(form, 'scope')
  const configuration = {
    code: read(form, 'code').toUpperCase(),
    discount_kind: read(form, 'kind'),
    discount_value: parseInr(read(form, 'value')),
    scope,
    course_ids: scope === 'courses' ? [...new Set(form.getAll('courses'))] : [],
    lesson_ids: scope === 'lessons' ? [...new Set(form.getAll('lessons'))] : [],
    valid_from: asIst(read(form, 'from')),
    valid_to: asIst(read(form, 'until')),
    total_limit: Number(read(form, 'total')),
    learner_limit: Number(read(form, 'perLearner')),
    learner_id: null,
    enabled: form.get('enabled') === 'on',
  }
  const email = read(form, 'email')
  const reason = read(form, 'reason')
  const wrong = couponProblem({ ...configuration, email, reason })
  if (wrong) return wrong
  if (email) {
    const { data, error } = await client.rpc('find_coupon_learner', { email })
    if (error || !data) return problem('email', 'No active learner matched that email address.')
    configuration.learner_id = data
  }
  const { error } = await client.rpc('save_checkout_coupon', { coupon, reason, configuration })
  if (error?.code === '23505') return problem('code', 'This coupon code is already in use.')
  if (error) return problem(null, 'The coupon could not be saved. Check that the limits cover orders already using the code.')
  redirect(commerceUrl({ status: 'saved' }))
}
