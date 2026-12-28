'use client'

import { startTransition, useActionState, useEffect, useRef } from 'react'

// A staff form that keeps what was typed when the server says no: the reason shows here and the wrong field gets the focus.
export function StaffForm({ action, children, ...props }) {
  const [state, dispatch, pending] = useActionState((_previous, data) => action(data), null)
  const form = useRef(null)

  useEffect(() => {
    if (!state?.error) return
    const named = state.field && form.current.elements[state.field]
    const field = named?.length && !named.options ? named[0] : named
    field?.setAttribute('aria-invalid', 'true')
    ;(field || form.current.querySelector('.form-error')).focus()
  }, [state])

  return <form {...props} ref={form} action={dispatch} aria-busy={pending}
    onInput={event => event.target.removeAttribute('aria-invalid')}
    onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget, event.nativeEvent.submitter)
      if (!pending) startTransition(() => dispatch(data))
    }}>
    {state?.error && !pending && <p className="notice form-error" role="alert" tabIndex={-1}>{state.error}</p>}
    {children}
  </form>
}
