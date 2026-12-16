'use client'

import { useState } from 'react'
import { updateAccountRole, updateAccountStatus } from './actions'
import { ManualRecovery } from './manual-recovery'

export function AccountControls({ people, search, page }) {
  const [account, setAccount] = useState('')
  const href = number => '/dashboard/access?' + new URLSearchParams({ search, accounts: number })
  return <div className="workspace-columns account-panels">
    <section className="panel">
      <h2>Accounts</h2>
      <form action="/dashboard/access"><label>Search by name, email or role<input type="search" name="search" defaultValue={search} maxLength={254} /></label></form>
      {people?.length ? <ul className="account-list">{people.slice(0, 25).map(person => <li key={person.id}>
        <button type="button" onClick={() => { setAccount(person.email); document.getElementById('account-controls-title')?.scrollIntoView({ block: 'center' }) }}>
          <strong>{person.full_name || person.email}</strong>
          {person.full_name && <span>{person.email}</span>}
          <small>{person.account_role.replace('_', ' ')} <span>{person.deactivated_at ? 'Deactivated' : 'Active'}</span></small>
        </button>
      </li>)}</ul> : <p>{people ? 'No matching accounts.' : 'Accounts could not be loaded.'}</p>}
      {page > 1 && <a href={href(page - 1)}>Previous accounts</a>}{' '}
      {people?.length > 25 && <a href={href(page + 1)}>More accounts</a>}
    </section>
    <section className="panel" aria-labelledby="account-controls-title">
    <h2 id="account-controls-title">Manage an account</h2>
    {account ? <>
      <div className="selected-account"><strong>{account}</strong><button className="text-action" type="button" onClick={() => setAccount('')}>Change email</button></div>
      <details className="subsection">
        <summary>Change access level</summary>
        <form action={updateAccountRole}>
          <input type="hidden" name="email" value={account} />
          <p className="hint">The access level determines which learning and administration tools this account can use.</p>
          <label>Access level<select name="role" required defaultValue="">
            <option value="" disabled>Select a role</option>
            <option value="learner">Learner</option><option value="admin">Admin</option><option value="super_admin">Super Admin</option>
          </select></label>
          <button className="button">Save access level</button>
        </form>
      </details>
      <details className="subsection">
        <summary>Deactivate or reactivate</summary>
        <form action={updateAccountStatus}>
          <input type="hidden" name="email" value={account} />
          <p className="hint">Deactivation prevents the account from signing in and using the LMS.</p>
          <label>Account status<select name="state" required defaultValue="">
            <option value="" disabled>Select status</option><option value="active">Active</option><option value="inactive">Deactivated</option>
          </select></label>
          <label>Reason<textarea name="reason" required rows={2} maxLength={500} /></label>
          <button className="button">Save account status</button>
        </form>
      </details>
      <details className="subsection">
        <summary>Manual password recovery</summary>
        <ManualRecovery email={account} key={account} />
      </details>
    </> : <form onSubmit={event => {
      event.preventDefault()
      setAccount(String(new FormData(event.currentTarget).get('email')).trim())
    }}>
      <label>Account email<input name="email" type="email" required maxLength={254} /></label>
      <button className="button">Continue</button>
    </form>}
  </section></div>
}
