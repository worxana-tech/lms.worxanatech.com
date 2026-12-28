'use client'

import { createContext, startTransition, use, useActionState, useEffect, useRef } from 'react'

const Problem = createContext(null)

// Put this next to a field to show its reason there. The form then needs `reasons`.
export function FieldReason({ name }) {
  const problem = use(Problem)
  return problem?.field === name && <span className="field-reason" role="alert">{problem.error}</span>
}

// A staff form that keeps what was typed when the server says no: the reason shows here and the wrong field gets the focus.
export function StaffForm({ action, children, reasons = false, ...props }) {
  const [state, dispatch, pending] = useActionState((_previous, data) => action(data), null)
  const form = useRef(null)
  const problem = pending || !state?.error ? null : state

  useEffect(() => {
    if (!state?.error) return
    const named = state.field && form.current.elements[state.field]
    const field = named?.length && !named.options ? named[0] : named
    field?.setAttribute('aria-invalid', 'true')
    // A field inside a closed part cannot take the focus.
    const closed = field?.closest('details')
    if (closed) closed.open = true
    ;(field || form.current.querySelector('.form-error'))?.focus()
  }, [state])

  return <form {...props} ref={form} action={dispatch} aria-busy={pending}
    onInput={event => event.target.removeAttribute('aria-invalid')}
    onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget, event.nativeEvent.submitter)
      if (!pending) startTransition(() => dispatch(data))
    }}>
    {problem && !(reasons && problem.field) && <p className="notice form-error" role="alert" tabIndex={-1}>{problem.error}</p>}
    <Problem value={problem}>{children}</Problem>
  </form>
}
