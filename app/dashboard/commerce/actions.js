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

export async function savePaymentWindow(form) {
  const { client } = await requireSuperAdmin(true)
  const hours = Number(read(form, 'hours'))
  const reason = read(form, 'reason')
  if (!Number.isInteger(hours) || hours < 1 || hours > 720 || !reason || reason.length > 500) redirect(commerceUrl({ view: 'settings', status: 'invalid' }))
  const { error } = await client.rpc('set_payment_window', { hours, reason })
  redirect(commerceUrl({ view: 'settings', status: error ? 'error' : 'saved' }))
}

export async function saveCoupon(coupon, learner, form) {
  const edit = { view: coupon ? undefined : 'create', coupon: isRecordId(coupon) ? coupon : null,
    learner: isRecordId(learner) ? learner : null }
  const { client } = await requireSuperAdmin(true)
  const code = read(form, 'code').toUpperCase()
  const discount_kind = read(form, 'kind')
  const discount_value = parseInr(read(form, 'value'))
  const scope = read(form, 'scope')
  const course_ids = scope === 'courses' ? [...new Set(form.getAll('courses'))] : []
  const lesson_ids = scope === 'lessons' ? [...new Set(form.getAll('lessons'))] : []
  const valid_from = asIst(read(form, 'from'))
  const valid_to = asIst(read(form, 'until'))
  const total_limit = Number(read(form, 'total'))
  const learner_limit = Number(read(form, 'perLearner'))
  const email = read(form, 'email')
  const reason = read(form, 'reason')
  if ((coupon && !isRecordId(coupon)) || !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) ||
    !['percent','fixed'].includes(discount_kind) || !discount_value || (discount_kind === 'percent' && discount_value > 10000) ||
    !['all','courses','lessons'].includes(scope) || (scope === 'courses' && !course_ids.length) || (scope === 'lessons' && !lesson_ids.length) ||
    [...course_ids,...lesson_ids].length > 100 || ![...course_ids,...lesson_ids].every(isRecordId) ||
    !valid_from || !valid_to || valid_to <= valid_from || !Number.isInteger(total_limit) || total_limit < 1 || total_limit > 100000 ||
    !Number.isInteger(learner_limit) || learner_limit < 1 || learner_limit > total_limit ||
    email.length > 254 || !reason || reason.length > 500) redirect(commerceUrl({ ...edit, status: 'invalid' }))
  let learner_id = null
  if (email) {
    const { data, error } = await client.rpc('find_coupon_learner', { email })
    if (error || !data) redirect(commerceUrl({ ...edit, status: 'learner' }))
    learner_id = data
  }
  const enabled = form.get('enabled') === 'on'
  const { error } = await client.rpc('save_checkout_coupon', { coupon, reason, configuration: {
    code, discount_kind, discount_value, scope, course_ids, lesson_ids, valid_from, valid_to, total_limit, learner_limit, learner_id, enabled,
  } })
  redirect(error ? commerceUrl({ ...edit, status: error.code === '23505' ? 'duplicate' : 'coupon-error' }) : commerceUrl({ status: 'saved' }))
}
