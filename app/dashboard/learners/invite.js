'use client'

import { useState } from 'react'

export function InviteLearner() {
  const [link, setLink] = useState('')
  return <div>
    <button type="button" className="button" onClick={() => setLink(location.origin + '/account?mode=signup')}>Add learner</button>
    {link && <label>Share this signup link<input readOnly onFocus={event => event.target.select()} value={link} /></label>}
  </div>
}
