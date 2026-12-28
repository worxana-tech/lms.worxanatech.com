'use client'

import { startTransition, useActionState, useEffect, useRef, useState } from 'react'
import { Options } from '../rule-controls'
import { sections, images, requiredFields } from '../../../lib/platform-fields'
import { HomeCopy } from '../../home-copy'
import { useUnsavedWarning } from '../courses/unsaved-warning'
import { saveSettings } from './actions'

const social = sections.support.filter(([name]) => name.startsWith('social_'))

export function SectionForm({ section, title, values, previews, inherited, children }) {
  const [state, action, pending] = useActionState(saveSettings.bind(null, section), {})
  const [fields, setFields] = useState(values)
  const [dirty, setDirty] = useState(false)
  const [answered, setAnswered] = useState(true)
  const form = useRef(null)
  useUnsavedWarning(dirty)

  useEffect(() => {
    if (state.saved) {
      setDirty(false)
      for (const file of form.current.querySelectorAll('[type=file]')) file.value = ''
    } else if (state.error) {
      const field = state.field && form.current.elements[state.field]
      const card = field && field.closest('details')
      if (card) card.open = true
      field?.setAttribute('aria-invalid', 'true')
      ;(field || form.current.querySelector('.form-error'))?.focus()
    }
  }, [state])

  const field = ([name, label, maxLength, hint]) => {
    const multi = name.includes('address') || name === 'hero_intro' || name.endsWith('_text')
    const props = { name, maxLength, required: requiredFields.includes(name), value: fields[name] ?? '',
      onChange: event => setFields({ ...fields, [name]: event.target.value }) }
    return <label key={name}>
      <span>{label}{props.required && ' *'}</span>
      {multi ? <textarea {...props} rows={3} /> : <input {...props} type={name.endsWith('_email') ? 'email' : name.endsWith('_phone') ? 'tel' : 'text'} />}
      <small className="hint">{hint}{!values[name] && <strong> {inherited.includes(name) ? 'Using the deployment setting' : 'Not set'}</strong>}</small>
    </label>
  }
  return <section className="panel settings-panel" aria-label={title}>
    {children}
    <form ref={form} action={action} aria-busy={pending} onChange={event => {
      event.target.removeAttribute('aria-invalid')
      setDirty(true)
      setAnswered(false)
    }} onSubmit={event => {
      event.preventDefault()
      if (pending) return
      setAnswered(true)
      const data = new FormData(event.currentTarget)
      startTransition(() => action(data))
    }}>
      <div className="settings-fields">
        {sections[section].filter(([name]) => !/^(card|social)_/.test(name)).map(field)}
      </div>
      {section === 'support' && <details className="settings-card">
        <summary>Social links · {social.filter(([name]) => fields[name]).length || 'Not set'}{social.some(([name]) => fields[name]) && ' of 4 set'}</summary>
        <div className="settings-fields">{social.map(field)}</div>
      </details>}
      {section === 'home' && <div className="settings-images">{[1, 2, 3, 4].map(card => <details key={card} className="settings-card">
        <summary>Card {card} · {fields[`card_${card}_title`] || 'Not set'}</summary>
        <div className="settings-fields">{sections.home.filter(([name]) => name.startsWith(`card_${card}_`)).map(field)}</div>
      </details>)}</div>}
      {section === 'home' && <div className="settings-preview" aria-label="Home preview"><HomeCopy settings={fields} preview /></div>}
      {images[section] && <div className="settings-images">{images[section].map(([name, label, hint]) => <div key={name} className="media-field">
        {previews[name] && <img src={previews[name]} alt={'Current ' + label.toLowerCase()} />}
        <label>{label}<input name={name} type="file" accept="image/png,image/jpeg,image/webp" />
          <small className="hint">{hint} PNG, JPEG or WebP up to {name === 'qr_path' ? 2 : 1} MB.{!values[name] && <strong> Not set</strong>}</small>
        </label>
        {values[name] && <Options name={name + '_choice'} legend="If no replacement is selected" value="keep"
          options={[['keep', 'Keep'], ['remove', 'Remove']]} />}
      </div>)}</div>}
      <div className="settings-save">
        <button type="submit" className="button" disabled={pending}>{pending ? 'Saving…' : 'Save ' + title.toLowerCase()}</button>
        {answered && !pending && (state.saved || state.error) && <p className={state.error ? 'notice form-error' : 'notice'} tabIndex={-1} role={state.error ? 'alert' : 'status'}>{state.error || title + ' saved.'}</p>}
      </div>
    </form>
  </section>
}
