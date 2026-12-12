'use client'

import { useBrand } from '../../../brand-context'

import { useActionState, useState } from 'react'
import { checkoutMessages } from '../../../../lib/checkout-messages'
import { applyOrderCoupon } from '../actions'

export function OrderCouponForm({ order }) {
  const messages = checkoutMessages(useBrand().short)
  const [code, setCode] = useState('')
  const [status, apply, pending] = useActionState(applyOrderCoupon.bind(null, order), null)

  return <form action={apply} className="checkout-form subsection">
    <label>Coupon code<input name="coupon" required maxLength={32} autoComplete="off" value={code}
      onChange={event => setCode(event.target.value)} aria-invalid={Boolean(status)}
      aria-describedby={status ? 'order-coupon-message' : undefined} /></label>
    {status && <p className="notice" role="alert" id="order-coupon-message">{messages[status]}</p>}
    <button className="button" disabled={pending}>{pending ? 'Applying coupon…' : 'Apply coupon'}</button>
  </form>
}
