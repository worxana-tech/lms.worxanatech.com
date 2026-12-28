import Link from 'next/link'
import { StaffForm } from '../staff-form'
import { updateAccountRole, updateAccountStatus } from './actions'
import { ManualRecovery } from './manual-recovery'

const levels = { learner: 'Learner', admin: 'Admin', super_admin: 'Super Admin' }

export function AccountList({ people, search, page, open, notice }) {
  const href = account => {
    const query = new URLSearchParams()
    if (search) query.set('search', search)
    if (page > 1) query.set('accounts', page)
    if (account) query.set('account', account)
    return '/dashboard/access' + (query.size ? '?' + query : '')
  }
  return <ul className="account-list">{people.map(person => {
    const current = person.id === open
    return <li key={person.id} id={'account-' + person.id}>
      <Link href={href(current ? null : person.id)} scroll={false} aria-expanded={current}>
        <strong>{person.full_name || person.email}</strong>
        {person.full_name && <span>{person.email}</span>}
        <small>{levels[person.account_role]} <span>{person.deactivated_at ? 'Deactivated' : 'Active'}</span></small>
      </Link>
      {current && <section className="account-open" aria-label={'Manage ' + (person.full_name || person.email)}>
        {notice && <p className="notice" role="status">{notice}</p>}
        <Controls key={person.id + person.account_role + person.deactivated_at} person={person} search={search} page={page} />
      </section>}
    </li>
  })}</ul>
}

function Controls({ person, search, page }) {
  const place = <>
    <input type="hidden" name="email" value={person.email} />
    <input type="hidden" name="account" value={person.id} />
    <input type="hidden" name="search" value={search} />
    <input type="hidden" name="accounts" value={page} />
  </>
  return <>
    <details name="account-control">
      <summary>Change access level</summary>
      <StaffForm action={updateAccountRole}>
        {place}
        <p className="hint">The access level determines which learning and administration tools this account can use.</p>
        <label>Access level<select name="role" required defaultValue="">
          <option value="" disabled>Select a role</option>
          {Object.entries(levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <button className="button">Save access level</button>
      </StaffForm>
    </details>
    <details name="account-control">
      <summary>Deactivate or reactivate</summary>
      <StaffForm action={updateAccountStatus}>
        {place}
        <p className="hint">Deactivation prevents the account from signing in and using the LMS.</p>
        <label>Account status<select name="state" required defaultValue="">
          <option value="" disabled>Select status</option><option value="active">Active</option><option value="inactive">Deactivated</option>
        </select></label>
        <label>Reason<textarea name="reason" required rows={2} maxLength={500} /></label>
        <button className="button">Save account status</button>
      </StaffForm>
    </details>
    <details name="account-control">
      <summary>Manual password recovery</summary>
      <ManualRecovery email={person.email} />
    </details>
  </>
}
