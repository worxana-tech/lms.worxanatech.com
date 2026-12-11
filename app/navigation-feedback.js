'use client'

import { useLinkStatus } from 'next/link'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { useFormStatus } from 'react-dom'
import { Icon } from './icons'

export function LinkPending() {
  const { pending } = useLinkStatus()
  return pending ? <span className="link-pending" data-nav-pending role="status">
    <span className="sr-only">Opening page…</span>
  </span> : null
}

export function LessonSubmit({ children, arrow = false }) {
  const { pending } = useFormStatus()
  return <button className="button" disabled={pending} aria-busy={pending || undefined} data-nav-pending={pending ? '' : undefined}>
    {pending ? 'Opening lesson…' : children} {arrow && <Icon name="arrow" />}
  </button>
}

export function RetryPage() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return <button type="button" className="button secondary" disabled={pending}
    onClick={() => startTransition(() => router.refresh())}>
    {pending ? 'Trying again…' : 'Try again'}
  </button>
}
