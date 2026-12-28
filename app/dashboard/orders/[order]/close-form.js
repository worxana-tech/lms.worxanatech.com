'use client'

import { useActionState, useState } from 'react'
import { closeOrder } from '../actions'

const problems = {
  invalid: 'Write a reason of up to 500 characters.',
  error: 'This could not be saved. Refresh the page to check the order, then try again.',
}

export function CloseOrderForm({ order, outcome, label, button, className }) {
  const [reason, setReason] = useState('')
  const [status, action, pending] = useActionState(closeOrder.bind(null, order, outcome), null)
  return <form action={action} className={className}>
    <label>{label}<textarea name="reason" required maxLength={500} rows={2} value={reason} onChange={event => setReason(event.target.value)} /></label>
    {status && <p className="notice" role="alert">{problems[status]}</p>}
    <button className="button" disabled={pending}>{button}</button>
  </form>
}
