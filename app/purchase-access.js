import { dateTimeInIndia } from '../lib/dates'

export function PurchaseAccess({ days, special = false, courseExpiry }) {
  if (!Number.isInteger(days) || days < 1) return null
  return <p className="hint">
    {special ? 'Up to ' : ''}{days} {days === 1 ? 'day' : 'days'} of access from approval.
    {courseExpiry && <> The lesson ends when your course access ends on <time dateTime={courseExpiry}>{dateTimeInIndia(courseExpiry)} IST</time> if that comes first.</>}
  </p>
}
