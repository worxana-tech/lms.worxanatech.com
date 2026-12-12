'use client'

import { useActionState, useState } from 'react'
import { Options } from '../rule-controls'
import { sections, images, requiredFields } from '../../../lib/platform-fields'
import { HomeCopy } from '../../home-copy'
import { saveSettings } from './actions'

export function SectionForm({ section, title, values, previews, inherited, children }) {
  const [state, action, pending] = useActionState(saveSettings.bind(null, section), {})
  const [fields, setFields] = useState(values)
  const [dirty, setDirty] = useState(false)
  return <section id={section} className="panel settings-panel">
    <h2>{title}</h2>
    {children}
    <form action={action} onChange={() => setDirty(true)} onSubmit={() => setDirty(false)}>
      <div className="settings-fields">
        {sections[section].map(([name, label, maxLength, hint]) => {
          const multi = name.includes('address') || name === 'hero_intro' || name.endsWith('_text')
          const props = { name, maxLength, required: requiredFields.includes(name), value: fields[name] ?? '',
            onChange: event => setFields({ ...fields, [name]: event.target.value }) }
          return <label key={name} className={name.startsWith('hero_') ? 'wide-field' : undefined}>
            <span>{label}{props.required && ' *'}</span>
            {multi ? <textarea {...props} rows={3} /> : <input {...props} type={name.endsWith('_email') ? 'email' : name.endsWith('_phone') ? 'tel' : 'text'} />}
            <small className="hint">{hint}{inherited.includes(name) && !values[name] && <strong> Using the deployment setting</strong>}</small>
          </label>
        })}
      </div>
      {section === 'home' && <div className="settings-preview" aria-label="Home preview"><HomeCopy settings={fields} preview /></div>}
      {images[section]?.map(([name, label, hint]) => <div key={name} className="media-field">
        {previews[name] && <img src={previews[name]} alt={'Current ' + label.toLowerCase()} />}
        <label>{label}<input name={name} type="file" accept="image/png,image/jpeg,image/webp" />
          <small className="hint">{hint} PNG, JPEG or WebP up to {name === 'qr_path' ? 2 : 1} MB.</small>
        </label>
        {values[name] && <Options name={name + '_choice'} legend="If no replacement is selected" value="keep"
          options={[['keep', 'Keep'], ['remove', 'Remove']]} />}
      </div>)}
      <div className="settings-save">
        <button type="submit" className="button" disabled={pending}>{pending ? 'Saving…' : 'Save ' + title.toLowerCase()}</button>
        {!dirty && !pending && (state.saved || state.error) && <p className="notice" role={state.error ? 'alert' : 'status'}>{state.error || title + ' saved.'}</p>}
      </div>
    </form>
  </section>
}
