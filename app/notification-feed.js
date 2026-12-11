'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { dateTimeInIndia } from '../lib/dates'

export function NotificationFeed() {
  const [response, setResponse] = useState(null)
  const [attempt, retry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const result = await fetch('/api/notifications', { signal: controller.signal, cache: 'no-store' })
        if (!result.ok) throw new Error('Notification request failed')
        const { items } = await result.json()
        if (!controller.signal.aborted) setResponse({ items })
      } catch {
        if (!controller.signal.aborted) setResponse({ error: true })
      }
    }
    load()
    return () => controller.abort()
  }, [attempt])

  return <div className="notification-feed">
    <h2>Notifications</h2>
    {!response ? <p role="status">Loading notifications…</p>
      : response.error ? <>
        <p role="status">Notifications could not be loaded.</p>
        <button type="button" className="text-action" onClick={() => {
          setResponse(null)
          retry(value => value + 1)
        }}>Try again</button>
      </> : response.items.length ? <ul className="notification-list" aria-label="Recent notifications">
        {response.items.map(item => <li key={item.id}>
          {item.href ? <Link href={item.href} prefetch={false}>
            {item.message}<time dateTime={item.created_at}>{dateTimeInIndia(item.created_at)} IST</time>
          </Link> : <div>
            {item.message}<time dateTime={item.created_at}>{dateTimeInIndia(item.created_at)} IST</time>
          </div>}
        </li>)}
      </ul> : <p role="status">You’re all caught up.</p>}
  </div>
}
