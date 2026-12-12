import Link from 'next/link'
import { displaySetting, groups, preview, selection } from '../settings-groups'
import { courseEditorUrl } from '../editor-links'
import { copySettings } from '../settings-actions'

export async function CopySettings({ client, course, query }) {
  const { data: choices, error } = await client.from('courses').select('id,title,status')
    .neq('id', course.id).neq('status', 'archived').order('title').order('id')
  const source = choices?.find(row => row.id === query.source)
  const selected = selection([query.group].flat())
  const from = source && selected.length
    ? (await client.from('courses').select('*').eq('id', source.id).neq('status', 'archived').maybeSingle()).data : null
  const result = from && preview(from, course, selected)
  const title = 'Copy settings from another course'
  return <details id="copy-settings" className="panel settings-copy" open={query.copy === 'open' || Boolean(query.source)}>
    <summary>{title}</summary>
    {error ? <p role="alert">Courses could not be loaded. Try again.</p>
      : !choices?.length ? <p>There are no other active courses to copy from.</p>
      : <>
        <form method="get" action={courseEditorUrl(course.id) + '#copy-settings'}>
          <input type="hidden" name="view" value="settings" />
          <label>Source course<select name="source" required defaultValue={source?.id ?? ''}>
            <option value="">Choose a course</option>
            {choices.map(row => <option key={row.id} value={row.id}>{row.title} ({row.status})</option>)}
          </select></label>
          <fieldset className="rule"><legend>Settings to copy</legend>
            <div className="rule-options">{Object.entries(groups).map(([key, [label]]) =>
              <label className="rule-option" key={key}><input type="checkbox" name="group" value={key}
                defaultChecked={selected.includes(key)} /><span><strong>{label}</strong></span></label>)}</div>
          </fieldset>
          <button className="button secondary">Preview changes</button>
        </form>
        {query.source && !result && <p role="alert">Choose an available source course and at least one group.</p>}
        {result && (result.changes.length ? <section className="copy-preview" aria-label="Copy preview">
          <h3>Changes from {from.title}</h3>
          <p>{selected.map(key => groups[key][0]).join(' · ')}</p>
          <dl>{result.changes.map(([field, label]) => <div key={field}>
            <dt>{label}</dt><dd>{displaySetting(field, course[field])} → <strong>{displaySetting(field, from[field], true)}</strong></dd>
          </div>)}</dl>
          <p className="hint">Only the settings above change. Prices, content, batches and existing learner records stay as they are.</p>
          <form action={copySettings.bind(null, course.id, from.id, selected, result.digest)}>
            <button className="button" name="confirm" value="yes">Confirm copy</button>
            <Link href={courseEditorUrl(course.id, { view: 'settings' })}>Cancel</Link>
          </form>
        </section> : <p className="notice" role="status">These settings already match.</p>)}
      </>}
  </details>
}
