'use client'

import { useEffect, useRef, useState } from 'react'
import './setup.css'
import Link from 'next/link'
import { courseSteps, courseTopics, setupValues, validateStep } from './setup-fields'
import { FieldGroups, fileProblems, focusField, inFieldOrder, SetupErrors } from './setup-wizard'
import { useUnsavedWarning } from './unsaved-warning'

// One settings topic of a course that already exists: check everything, save once, go back to the list.
export function TopicForm({ record, meta, topic, action, done, cancel, children }) {
  const [values, setValues] = useState(() => setupValues(record, 'course'))
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const form = useRef(null)
  const checked = useRef(false)
  const release = useUnsavedWarning(dirty)
  const current = [...courseTopics(values, meta), ...courseSteps(values, meta)].find(item => item.id === topic)

  useEffect(() => {
    if (checked.current && Object.keys(errors).length) focusField(form.current, Object.keys(errors)[0])
    checked.current = false
  }, [errors])

  function change(name, value) {
    setValues(previous => ({ ...previous, [name]: value }))
    setErrors(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== name)))
    setDirty(true)
  }

  function fail(problems) {
    checked.current = true
    setErrors(problems)
  }

  async function save(event) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(form.current)
    const problems = { ...validateStep(current, values, meta, true), ...fileProblems(data) }
    if (Object.keys(problems).length) {
      return fail(inFieldOrder(current, problems))
    }
    setBusy(true)
    try {
      const result = await action(record.id, topic, data)
      if (result.errors) {
        fail(result.errors)
        setBusy(false)
        return
      }
      release()
      window.location.assign(done)
    } catch {
      fail({ review: 'The server did not confirm this change. Try again.' })
      setBusy(false)
    }
  }

  return <form className={'wizard topic-form ' + topic + '-settings'} ref={form} noValidate onSubmit={save}>
    <header className="step-heading"><h2 id="setup-heading" tabIndex={-1}>{current.title}</h2></header>
    <div className="wizard-body">
      <SetupErrors errors={errors} go={name => focusField(form.current, name)} />
      <FieldGroups step={current} values={values} errors={errors} change={change} disabled={busy} extra={part => <>
        {part.id === 'details' && values.thumbnail_url && <img className="picture-preview" alt="Current course picture" src={values.thumbnail_url} />}
        {part.id === 'access' && values.enrolment_kind === 'batches' &&
          <Link href={'/dashboard/courses/' + record.id + '?view=classes'}>Manage batches ({meta.batchCount})</Link>}
        {part.id === 'certificate' && values.certificate_signature_path && <p className="hint">A signature is on file.</p>}
      </>} />
      {children}
    </div>
    <footer className="wizard-bar quiz-save-bar">
      {cancel ? <Link className="button secondary" href={cancel}>Cancel</Link> : <span />}
      <span />
      <button className="button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </footer>
  </form>
}
