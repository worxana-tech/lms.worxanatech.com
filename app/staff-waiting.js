'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Icon } from './icons'
import { LinkPending } from './navigation-feedback'
import { Sheet } from './sheet'

const MAX_AGE = 60_000
const EMPTY = { waiting: null, failed: false, at: 0 }

// One answer shared by the bell and the Overview, so they never show different numbers.
let state = EMPTY
let request = null
const listeners = new Set()
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }
function publish(next) { state = next; for (const listener of listeners) listener() }

function accept(waiting) {
  if (state.waiting && waiting.checkedAt < state.waiting.checkedAt) return
  publish({ waiting, failed: waiting.unavailable === true, at: Date.now() })
}

function refresh() {
  if (request) return request.promise
  const controller = new AbortController()
  const promise = (async () => {
    try {
      const response = await fetch('/api/staff-waiting', { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) throw new Error('Waiting work request failed')
      const waiting = await response.json()
      if (!controller.signal.aborted) accept(waiting)
    } catch {
      if (!controller.signal.aborted) publish({ waiting: null, failed: true, at: Date.now() })
    } finally {
      if (request?.controller === controller) request = null
    }
  })()
  request = { controller, promise }
  return promise
}

// Signing out must not leave one person's numbers for the next.
function forget() {
  request?.controller.abort()
  request = null
  state = EMPTY
}

export function WaitingRows({ waiting }) {
  return <>
    {waiting.rows.length > 0 && <ul className="waiting-list">{waiting.rows.map(row => <li key={row.key}>
      <strong className="waiting-count">{row.count}</strong>
      <span className="waiting-name">{row.label}</span>
      <Link className="button secondary transition-link" href={row.href} prefetch={false}>{row.action}<LinkPending /></Link>
    </li>)}</ul>}
    {waiting.rows.length === 0 && waiting.failed.length === 0 && <p className="hint">Nothing is waiting for you.</p>}
  </>
}

// The Overview hands its own numbers to the bell. A page restored by the Back
// button carries numbers the bell has already seen, so ask the server again.
export function ShareWaiting({ waiting }) {
  const router = useRouter()
  const shared = useSyncExternalStore(subscribe, () => state, () => EMPTY)
  useEffect(() => {
    if (state.waiting && waiting.checkedAt <= state.waiting.checkedAt) router.refresh()
    else accept(waiting)
  }, [waiting, router])
  // The bell was opened on this page and found newer numbers: bring the page up to date.
  useEffect(() => {
    const newer = shared.waiting
    if (newer && newer.checkedAt > waiting.checkedAt && describe(newer) !== describe(waiting)) router.refresh()
  }, [shared, waiting, router])
  return null
}
const describe = waiting => JSON.stringify([waiting.rows.map(row => [row.key, row.count]), waiting.failed])

export function WaitingButton() {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const { waiting, failed } = useSyncExternalStore(subscribe, () => state, () => EMPTY)
  useEffect(() => forget, [])
  useEffect(() => {
    setOpen(false)
    // The Overview shares the numbers it was drawn with, so it needs no second request.
    if (path !== '/dashboard' && Date.now() - state.at > MAX_AGE) refresh()
  }, [path])
  const total = waiting && !failed ? waiting.total : 0
  const label = !total ? 'Waiting work' : `Waiting work, ${total} ${total === 1 ? 'item' : 'items'}`
  return <>
    <button type="button" className="icon-button notification-button" aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setOpen(true); refresh() }}>
      <Icon name="bell" />{total > 0 && <span className="bell-count" aria-hidden="true">{total > 9 ? '9+' : total}</span>}
    </button>
    <Sheet open={open} onClose={close} title="Waiting for you" className="notification-sheet">
      <div className="waiting-sheet" onClick={event => { if (event.target.closest('a')) close() }}>
        {failed ? <>
          <p role="status">Waiting work could not be loaded.</p>
          <button type="button" className="text-action" onClick={refresh}>Try again</button>
        </> : !waiting ? <p role="status">Loading waiting work…</p> : <>
          <WaitingRows waiting={waiting} />
          {waiting.failed.length > 0 && <p role="status">Could not load: {waiting.failed.join(', ')}.{' '}
            <button type="button" className="text-action" onClick={refresh}>Try again</button></p>}
        </>}
      </div>
    </Sheet>
  </>
}
