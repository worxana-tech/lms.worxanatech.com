'use client'

import { useEffect, useRef, useState } from 'react'
import './setup.css'
import Link from 'next/link'
import { Options } from '../rule-controls'
import { pendingSteps, setupSteps, setupValues, validateStep } from './setup-fields'

function SetupField({ f, value, error, change }) {
  const id = 'setup-' + f.name
  const required = !f.optional && <span className="required-note" aria-hidden="true">Required</span>
  const label = <>{f.label} {required}</>
  const props = { id, name: f.name, 'aria-label': f.label, value: value || '', required: !f.optional,
    onChange: event => change(f.name, event.target.value), 'aria-invalid': error ? true : undefined,
    'aria-describedby': [f.hint && id + '-hint', error && id + '-error'].filter(Boolean).join(' ') || undefined }
  return <div className="setup-field" data-invalid={error ? true : undefined}>
    {f.type === 'choice' ? <Options name={f.name} legend={label} options={f.options} value={value}
      inputId={id} invalid={Boolean(error)} onChange={change} required={!f.optional} />
      : <><label htmlFor={id}>{label}</label>
        {f.type === 'textarea' ? <textarea {...props} rows={3} maxLength={f.max} />
          : f.type === 'select' ? <select {...props}><option value="">{f.placeholder || 'Choose a lesson'}</option>
            {f.options.map(([key, name]) => <option value={key} key={key}>{name}</option>)}</select>
          : f.type === 'file' ? <>
            <input {...props} value={undefined} type="file" accept={f.name === 'picture' ? 'image/png,image/jpeg,image/webp' : 'image/png,image/jpeg'} />
            <small className="hint">{f.name === 'picture' ? 'PNG, JPEG or WebP up to 2 MB.' : 'PNG or JPEG up to 1 MB.'} Leave blank to keep the current image.</small>
          </> : <input {...props} type={f.type} min={f.min} max={f.max} step={f.step} maxLength={f.type === 'text' ? f.max : undefined}
            list={f.suggestions?.length ? id + '-list' : undefined} />}
        {f.suggestions?.length > 0 && <datalist id={id + '-list'}>{f.suggestions.map(item => <option key={item} value={item} />)}</datalist>}
      </>}
    {f.hint && <small className="hint" id={id + '-hint'}>{f.hint}</small>}
    {error && <p className="field-warning" id={id + '-error'}>{error}</p>}
  </div>
}

function Summary({ steps, values, edit, meta, questions }) {
  return <>
    {steps.slice(0,-1).map(step => <section key={step.id} className="setup-summary">
      <header><h3>{step.title}</h3><button type="button" className="text-action" aria-label={'Edit ' + step.title}
        onClick={() => edit(step.id)}>Edit</button></header>
      <dl>{step.fields.filter(f => !['reason','remove_signature'].includes(f.name)).map(f => {
        const value = values[f.name]
        const file = f.name === 'picture' ? values.thumbnail_url : values.certificate_signature_path
        const formatted = f.type === 'file' ? file && 'Uploaded' : f.options?.find(([key]) => key === value)?.[1] || value
        return <div key={f.name}><dt>{f.label}</dt><dd>{formatted || (f.optional ? 'None' : 'Not chosen')}</dd></div>
      })}</dl>
      {step.id === 'details' && values.thumbnail_url && <img className="picture-preview" alt="Course picture" src={values.thumbnail_url} />}
      {step.id === 'access' && values.enrolment_kind === 'batches' && <p>{meta.batchCount} active batches</p>}
    </section>)}
    {(meta.kind === 'quiz' || meta.kind === 'practice') && <section className="setup-summary">
      <Link href={questions}>Questions ({meta.questionCount})</Link>
      {meta.questionProblems?.map(issue => <p className="field-warning" key={issue}>{issue}</p>)}
    </section>}
  </>
}

export function CourseLink({ id, draft, children }) {
  const [resume, setResume] = useState(draft)
  useEffect(() => {
    try { setResume(draft || Boolean(localStorage.getItem('setup-resume-' + id))) } catch {}
  }, [id, draft])
  return <Link className="stretched-link" href={'/dashboard/courses/' + id + (resume ? '?view=setup' : '')}>{children}</Link>
}

export function SetupWizard({ record = {}, meta: initialMeta, action, course, start, guided = false }) {
  const [meta, setMeta] = useState(initialMeta)
  const [id, setId] = useState(record.id || null)
  const [confirmed, setConfirmed] = useState(() => setupValues(record, meta.kind))
  const [values, setValues] = useState(confirmed)
  const [errors, setErrors] = useState({})
  const [serverMissing, setServerMissing] = useState([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [dirty, setDirty] = useState(false)
  const form = useRef(null)
  const alert = useRef(null)
  const validationAttempt = useRef(false)
  const strip = useRef(null)
  const practice = meta.kind === 'practice'
  const quiz = meta.kind === 'quiz' || practice
  const steps = setupSteps(values, meta)
  const savedSteps = setupSteps(confirmed, meta)
  const incomplete = pendingSteps(confirmed, meta)
  const first = savedSteps.find(s => incomplete.some(m => m.id === s.id)) || savedSteps.at(-1)
  const [topic, setTopic] = useState(start || (guided ? first.id : 'review'))
  const index = Math.max(0, steps.findIndex(s => s.id === topic))
  const current = steps[index]
  const previousTopic = useRef(topic)
  const review = current.id === 'review'
  const complete = s => s.id !== 'review' && !incomplete.some(m => m.id === s.id)
  const coursePath = '/dashboard/courses/' + (quiz ? course : id)
  const list = practice ? '/dashboard/practice' : quiz ? coursePath + '/quiz' : '/dashboard/courses'
  const path = quiz ? list + '/' + id : coursePath
  const questions = path + '?view=questions'
  const resumeKey = 'setup-resume-' + id
  const blocked = [...incomplete, ...serverMissing.filter(m => !incomplete.some(item => item.id === m.id))]
  const live = quiz ? record.published : record.status === 'published'
  const [reached, setReached] = useState(guided ? savedSteps.indexOf(first) : steps.length - 1)

  useEffect(() => {
    if (!id || start) return
    try {
      if (localStorage.getItem(resumeKey)) {
        setTopic(first.id)
        localStorage.removeItem(resumeKey)
      }
    } catch {}
  }, [])
  useEffect(() => {
    const selected = strip.current?.querySelector('[aria-current]')
    const reveal = () => {
      if (selected) selected.parentElement.scrollLeft = Math.max(0, selected.offsetLeft - 36)
    }
    reveal()
    window.addEventListener('resize', reveal)
    if (previousTopic.current !== topic && form.current.getBoundingClientRect().top < 80) {
      form.current.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
    previousTopic.current = topic
    return () => window.removeEventListener('resize', reveal)
  }, [topic])
  useEffect(() => {
    if (validationAttempt.current && Object.keys(errors).length) alert.current?.focus()
    validationAttempt.current = false
  }, [errors])
  useEffect(() => {
    if (!dirty) return
    const leave = e => { e.preventDefault(); e.returnValue = '' }
    const click = e => {
      if (e.target.closest('a[href]') && !e.target.closest('.setup-errors') && !confirm('Discard unsaved changes on this step?')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const traverse = e => {
      if (e.navigationType === 'traverse' && e.destination.sameDocument && e.cancelable &&
        !confirm('Discard unsaved changes on this step?')) e.preventDefault()
    }
    window.navigation?.addEventListener('navigate', traverse)
    window.addEventListener('beforeunload', leave)
    document.addEventListener('click', click, true)
    return () => {
      window.navigation?.removeEventListener('navigate', traverse)
      window.removeEventListener('beforeunload', leave)
      document.removeEventListener('click', click, true)
    }
  }, [dirty])

  function change(name, value) {
    setValues(previous => ({ ...previous, [name]: value }))
    setErrors(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== name)))
    setDirty(true)
    setMessage('')
  }

  function move(next) {
    if (busy || (dirty && !confirm('Discard unsaved changes on this step?'))) return
    setValues(confirmed)
    setDirty(false)
    setTopic(next)
    setErrors({})
    setMessage('')
  }

  function finish(key) {
    if (key) {
      try { localStorage.setItem('setup-resume-' + key, '1') } catch {}
    }
    window.location.assign(list)
  }

  async function save(later) {
    if (busy || (review && !later && (blocked.length || live))) return
    if (later && !dirty) return finish(id)
    const data = new FormData(form.current)
    const unchanged = !dirty && id && !review && complete(current)
    if (unchanged) data.set('checkOnly', 'yes')
    const problems = validateStep(current, values, meta, !unchanged)
    for (const name of ['picture','signature']) {
      const file = data.get(name)
      if (!file?.size) continue
      const picture = name === 'picture'
      if (file.size > (picture ? 2097152 : 1048576) || !['image/jpeg','image/png', ...(picture ? ['image/webp'] : [])].includes(file.type))
        problems[name] = picture ? 'Choose a PNG, JPEG or WebP image up to 2 MB.' : 'Choose a PNG or JPEG up to 1 MB.'
    }
    setMessage('')
    if (Object.keys(problems).length) {
      validationAttempt.current = true
      setErrors(problems)
      if (later && confirm('This step is incomplete. Leave it unfinished and keep earlier steps?')) {
        setDirty(false)
        setTimeout(() => finish(id), 0)
      }
      return
    }
    setBusy(true)
    try {
      const result = await action(id, current.id, data)
      if (result.errors) {
        validationAttempt.current = true
        setErrors(result.errors)
        setServerMissing(result.missing || [])
        return
      }
      setDirty(false)
      setErrors({})
      setServerMissing([])
      if (result.published) {
        window.location.assign(path + (quiz ? '?status=published' : '?view=settings&status=published'))
        return
      }
      const nextMeta = { ...meta, questionProblems: result.questionProblems || meta.questionProblems }
      const nextSteps = setupSteps(result.values, nextMeta)
      const missing = pendingSteps(result.values, nextMeta)
      const count = nextSteps.slice(0,-1).filter(s => !missing.some(m => m.id === s.id)).length
      setConfirmed(result.values)
      setValues(result.values)
      setMeta(nextMeta)
      setId(result.id)
      if (later) {
        setTimeout(() => finish(result.id), 0)
        return
      }
      const next = nextSteps[index + 1]
      setReached(Math.max(reached, index + 1))
      setTopic(next.id)
      if (!id) window.history.replaceState(null, '', (quiz ? list + '/' : '/dashboard/courses/') + result.id + (quiz ? '?resume=1' : '?view=setup'))
      setMessage('Saved · ' + count + ' of ' + nextSteps.length + ' steps done')
    } catch {
      validationAttempt.current = true
      setErrors({ review: 'The server did not confirm this change. Try again.' })
    } finally { setBusy(false) }
  }

  function target(name) {
    const linked = steps.find(s => s.fields.some(f => f.name === name))
    const switching = linked && linked.id !== current.id
    if (switching) {
      if (dirty && !confirm('Discard unsaved changes on this step?')) return
      setDirty(false)
      setValues(confirmed)
      setMessage('')
      setTopic(linked.id)
      setErrors({ [name]: errors[name] })
    }
    const focusField = () => {
      const input = form.current?.querySelector('#setup-' + CSS.escape(name)) || form.current?.querySelector('#setup-heading')
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    if (switching) requestAnimationFrame(focusField)
    else focusField()
  }

  return <form className={'wizard ' + topic + '-settings'} ref={form} noValidate onSubmit={event => { event.preventDefault(); save(false) }}>
    <header className="step-heading"><h2 id="setup-heading" tabIndex={-1}>Step {index + 1} of {steps.length} · {current.title}</h2>
      <span className="hint" role="status">{message}</span></header>
    <nav className="step-strip" aria-label="Setup steps" ref={strip}>{steps.map((step, i) =>
      <button type="button" key={step.id} disabled={busy || i > reached} aria-current={index === i ? 'step' : undefined}
        onClick={() => move(step.id)}>{complete(step) && i <= reached ? '✓ ' : ''}{step.title}</button>)}</nav>
    <div className="wizard-body">
      {Object.keys(errors).length > 0 && <div className="setup-errors" tabIndex={-1} ref={alert} role="alert">
        <strong>Check these items</strong><ul>{Object.entries(errors).map(([name, message]) =>
          <li key={name}>{name === 'questions' ? <Link href={questions}>{message}</Link> :
            <a href={'#setup-' + name} onClick={e => { e.preventDefault(); target(name) }}>{message}</a>}</li>)}</ul>
      </div>}
      {!quiz && !meta.finance && ['notifications','review'].includes(topic) && <p className="hint">The Super Admin sets the price</p>}
      {review ? <Summary steps={steps} values={confirmed} edit={move} meta={meta} questions={questions} /> :
        <fieldset key={topic} className="wizard-fields" disabled={busy}>
          {current.fields.map(f => <SetupField key={f.name} f={f} value={values[f.name]} error={errors[f.name]} change={change} />)}
          {!current.fields.length && <p>{values.kind ? 'This quiz type has no scoring rules.' : 'Choose a quiz type in Basics first.'}</p>}
          {topic === 'time' && values.availability === 'window' && <p className="hint">Enter at least one opening or closing time.</p>}
          {topic === 'details' && values.thumbnail_url && <img className="picture-preview" alt="Current course picture" src={values.thumbnail_url} />}
          {topic === 'access' && values.enrolment_kind === 'batches' && <Link href={coursePath + '?view=batches'}>Manage batches ({meta.batchCount})</Link>}
          {topic === 'certificate' && values.certificate_signature_path && <p className="hint">A signature is on file.</p>}
        </fieldset>}
    </div>
    <footer className="wizard-bar quiz-save-bar">
      {review && !live && blocked.length > 0 && <div className="publish-reason">To publish, finish: {blocked.map((step, i) =>
        <span key={step.id}>{i > 0 && ', '}{step.id === 'questions' ? <Link href={questions}>Questions</Link>
        : step.id === 'price' && !meta.finance ? 'Price (Super Admin)' :
        <button type="button" onClick={() => move(step.id)}>{step.title}</button>}</span>)}</div>}
      <button type="button" className="button secondary" disabled={busy || index === 0} onClick={() => move(steps[index - 1].id)}>Back</button>
      <button type="button" className="text-action" disabled={busy} onClick={() => save(true)}>Save and finish later</button>
      <button className="button" type="submit" disabled={busy || (review && (live || blocked.length > 0))}>
        {busy ? 'Checking…' : review ? live ? 'Published' : 'Publish' : 'Next'}</button>
    </footer>
  </form>
}
