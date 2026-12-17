'use client'

import { useEffect, useRef, useState } from 'react'
import { newCard, cardErrors, types } from '../../../../../lib/quiz-card'
import { QuestionBody, QuizBanner } from '../../../../quiz-question'
import { EditCard } from './edit-card'
import { FileImport } from './file-import'
import { moveCards, removeCard, saveCard } from './card-actions'

export function Builder({ course, quiz, questions, focus, actor, category }) {
  const [cards, setCards] = useState(questions)
  const [open, setOpen] = useState(quiz.published ? null : focus)
  const [pending, setPending] = useState(false)
  const [working, setWorking] = useState(false)
  const [adding, setAdding] = useState(false)
  const [preview, setPreview] = useState(false)
  const [step, setStep] = useState(0)
  const [archived, setArchived] = useState([])
  const [phone, setPhone] = useState(false)
  const [importing, setImporting] = useState(false)
  const [undo, setUndo] = useState(null)
  const [message, setMessage] = useState('')
  const [server, setServer] = useState({})
  const [storageError, setStorageError] = useState(false)
  const saving = useRef(null)
  const persisted = useRef(new Map(questions.map(q => [q.id, q])))
  const capacity = 100 - archived.length
  const latest = useRef(null)
  const survey = quiz.kind === 'survey'
  const key = 'quiz-draft:' + actor + ':' + quiz.id
  const active = cards.filter(q => q.active)
  const current = cards.find(q => q.id === open)
  const validate = q => ({ ...cardErrors(q, survey), ...(q.imageError ? { picture: q.imageError } : {}) })
  const errors = { ...(current ? validate(current) : {}), ...server }
  const invalid = Object.keys(errors).length > 0
  const jump = id =>
    requestAnimationFrame(() => document.getElementById('card-' + id)?.scrollIntoView({ block: 'start' }))

  useEffect(() => {
    if (quiz.published) return
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return
      const saved = JSON.parse(raw)
      const original = questions.find(q => q.id === saved.id)
      const restored = { ...saved, picture: saved.pendingImage || (saved.image_path ? original?.picture : null) }
      setCards(original ? questions.map(q => (q.id === saved.id ? restored : q)) : [...questions, restored])
      setOpen(saved.id)
      latest.current = restored
      setPending(true)
      jump(saved.id)
    } catch {
      setStorageError(true)
    }
  }, [key])
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(timer)
  }, [undo])
  useEffect(() => {
    if (!pending) return
    const leave = e => {
      e.preventDefault()
      e.returnValue = ''
    }
    const warn = e => {
      if (e.target.closest('a[href]') && !confirm('Leave with unsaved questions?')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', leave)
    document.addEventListener('click', warn, true)
    return () => {
      window.removeEventListener('beforeunload', leave)
      document.removeEventListener('click', warn, true)
    }
  }, [pending])
  useEffect(() => {
    if (!current || invalid || !pending || working || message) return
    const timer = setTimeout(() => commit(), 1000)
    return () => clearTimeout(timer)
  }, [current, invalid, pending, working, message])

  function remember(q) {
    latest.current = q
    setPending(!!q)
    try {
      if (q) localStorage.setItem(key, JSON.stringify({ ...q, picture: undefined }))
      else localStorage.removeItem(key)
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }
  function update(q) {
    setServer({})
    setMessage('')
    setCards(previous =>
      previous.some(c => c.id === q.id) ? previous.map(c => (c.id === q.id ? q : c)) : [...previous, q]
    )
    setOpen(q.id)
    remember(q)
  }
  async function commit() {
    if (saving.current) return saving.current
    const q = latest.current
    if (!q) return true
    if (Object.keys(validate(q)).length) {
      jump(q.id)
      return false
    }
    setWorking(true)
    setMessage('')
    const request = async () => {
      try {
        const form = new FormData()
        if (q.pendingImage) form.set('picture', await (await fetch(q.pendingImage)).blob(), 'picture')
        const result = await saveCard(course, quiz.id, { ...q, picture: undefined, pendingImage: undefined }, form)
        if (result.card) persisted.current.set(q.id, result.card)
        if (latest.current !== q) return false
        if (result.errors) {
          setServer(result.errors)
          return false
        }
        if (result.error) {
          setMessage(result.error)
          return false
        }
        setCards(previous => previous.map(c => (c.id === q.id ? result.card : c)))
        remember(null)
        setServer({})
        return true
      } catch {
        setMessage('The server did not confirm this question. Check your connection.')
        return false
      } finally {
        setWorking(false)
        saving.current = null
      }
    }
    saving.current = request()
    return saving.current
  }
  async function openCard(id) {
    if (quiz.published || id === open || !(await commit())) return
    setOpen(id)
    setAdding(false)
    if (id) jump(id)
  }
  async function add(kind, original) {
    if (cards.length >= capacity || !(await commit())) return
    const id = crypto.randomUUID()
    const card = original
      ? { ...(persisted.current.get(original.id) || original), id, quiz_id: undefined, position: cards.length + 1 }
      : newCard(kind, id, cards.length + 1)
    update(card)
    setAdding(false)
    jump(id)
  }
  async function move(index, direction) {
    if (!(await commit())) return
    const ordered = [...cards]
    ordered.splice(index + direction, 0, ...ordered.splice(index, 1))
    setWorking(true)
    try {
      const result = await moveCards(quiz.id, [...ordered.map(q => q.id), ...archived])
      if (result.error) return setMessage(result.error)
      setCards(previous => ordered.map((q, i) => ({ ...previous.find(c => c.id === q.id), position: i + 1 })))
      jump(open)
    } catch {
      setMessage('Could not change the question order. Reload and check the bank.')
    } finally {
      setWorking(false)
    }
  }
  async function remove(index) {
    if (working) return
    const card = cards[index]
    const local = !persisted.current.has(card.id)
    setWorking(true)
    try {
      const result = local ? {} : await removeCard(quiz.id, card.id)
      if (result.error) return setMessage(result.error)
      if (result.hidden) setArchived(previous => [...previous, card.id])
      else persisted.current.delete(card.id)
      setUndo({ card, index, hidden: result.hidden })
      setCards(previous => previous.filter(q => q.id !== card.id).map((q, i) => ({ ...q, position: i + 1 })))
      setOpen(null)
      setMessage('')
      setServer({})
      remember(null)
    } catch {
      setMessage('Check the question before trying to remove it again.')
    } finally {
      setWorking(false)
    }
  }
  async function restore() {
    if (!undo || !(await commit())) return
    const { card, index } = undo
    setUndo(null)
    if (undo.hidden) setArchived(previous => previous.filter(id => id !== card.id))
    const restored = [...cards.slice(0, index), card, ...cards.slice(index)].map((q, i) => ({ ...q, position: i + 1 }))
    setCards(restored)
    setOpen(card.id)
    remember(restored[index])
    jump(card.id)
    if (!Object.keys(validate(card)).length && (await commit())) {
      const ids = [...restored.map(q => q.id), ...archived.filter(id => id !== card.id)]
      const result = await moveCards(quiz.id, ids).catch(() => ({ error: 'Check the order after reloading.' }))
      if (result.error) setMessage(result.error)
    }
  }
  if (importing)
    return (
      <FileImport
        course={course}
        quiz={quiz.id}
        remaining={capacity - cards.length}
        onClose={() => setImporting(false)}
      />
    )
  const banner = (
    <QuizBanner
      title={quiz.title}
      instructions={quiz.instructions}
      category={category}
      points={active.reduce((sum, q) => sum + Number(q.marks || 0), 0)}
      minutes={quiz.time_limit_minutes}
    >
      <span>
        {active.length} {active.length === 1 ? 'question' : 'questions'}
      </span>
    </QuizBanner>
  )
  const forward = quiz.navigation === 'forward'
  if (preview)
    return (
      <section className="forms-column">
        <div className="card-toolbar">
          <button type="button" onClick={() => setPreview(false)}>
            Back to builder
          </button>
          <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>
            Computer
          </button>
          <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>
            Phone
          </button>
        </div>
        <div className="forms-column" data-phone={phone}>
          {banner}
          {quiz.time_limit_minutes && (
            <span role="timer">Time remaining {quiz.time_limit_minutes}:00 · Preview paused</span>
          )}
          {active.map(
            (q, i) =>
              (!forward || step === i) && (
                <fieldset className="quiz-card" key={q.id}>
                  <QuestionBody question={q} number={i + 1} />
                </fieldset>
              )
          )}
          <div className="preview-nav">
            <small>
              {forward ? 'Question ' + (step + 1) + ' of ' + active.length + ' · ' : ''}Preview answers are discarded.
            </small>
            {forward && step < active.length - 1 ? (
              <button type="button" className="button" onClick={() => setStep(step + 1)}>
                Next question
              </button>
            ) : (
              <button type="button" className="button" onClick={() => setPreview(false)}>
                Finish preview
              </button>
            )}
          </div>
        </div>
      </section>
    )
  return (
    <section className="forms-column">
      <div className="forms-heading form-status">
        {quiz.published ? (
          <span>Unpublish to edit questions.</span>
        ) : invalid ? (
          <button type="button" className="text-action field-warning" onClick={() => jump(open)}>
            1 question needs attention
          </button>
        ) : (
          <span role="status">{message ? 'Check changes' : working || pending ? 'Saving…' : 'All changes saved'}</span>
        )}
        <button
          type="button"
          className="button secondary"
          disabled={working || !active.length}
          onClick={async () => {
            if (await commit()) {
              setStep(0)
              setPreview(true)
              window.scrollTo(0, 0)
            }
          }}
        >
          Preview
        </button>
      </div>
      {message && (
        <div className="setup-errors" role="alert">
          {message}{' '}
          {pending && (
            <button type="button" onClick={commit}>
              Try again
            </button>
          )}
        </div>
      )}
      {storageError && (
        <p className="field-warning">
          This browser could not keep a local copy. Stay here until changes are confirmed.
        </p>
      )}
      {banner}
      {cards.map((q, index) =>
        q.id === open && !quiz.published ? (
          <form
            key={q.id}
            id={'card-' + q.id}
            className="panel forms-card card-open"
            noValidate
            onSubmit={e => {
              e.preventDefault()
              commit()
            }}
            onBlur={e => {
              if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && !invalid) commit()
            }}
          >
            <EditCard
              card={q}
              index={index}
              total={cards.length}
              atLimit={cards.length >= capacity}
              busy={working}
              errors={errors}
              survey={survey}
              change={patch => update({ ...q, ...patch })}
              copy={() => add(q.kind, q)}
              remove={() => remove(index)}
              move={delta => move(index, delta)}
            />
          </form>
        ) : (
          <div
            key={q.id}
            id={'card-' + q.id}
            className="closed-card"
            role={quiz.published ? undefined : 'button'}
            aria-label={quiz.published ? undefined : 'Edit question ' + (index + 1)}
            tabIndex={quiz.published ? undefined : 0}
            onKeyDown={e => {
              if (['Enter', ' '].includes(e.key)) {
                e.preventDefault()
                openCard(q.id)
              }
            }}
            onClick={() => openCard(q.id)}
          >
            {!q.active && <small className="quiz-chip">Hidden</small>}
            <fieldset className="quiz-card">
              <QuestionBody question={q} number={index + 1} displayOnly />
            </fieldset>
          </div>
        )
      )}
      {!quiz.published && (
        <>
          <div className="forms-heading">
            <button
              type="button"
              className="button"
              disabled={working || cards.length >= capacity}
              onClick={async () => {
                if (await commit()) {
                  setOpen(null)
                  setAdding(!adding)
                }
              }}
            >
              + Add new
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={working || cards.length >= capacity}
              onClick={async () => {
                if (await commit()) {
                  setImporting(true)
                  window.scrollTo(0, 0)
                }
              }}
            >
              Import questions
            </button>
          </div>
          {adding && (
            <div className="card-toolbar">
              {Object.entries(types)
                .filter(([k]) => (!survey || k !== 'number') && (quiz.course_id !== null || k !== 'short_text'))
                .map(([k, label]) => (
                  <button type="button" key={k} onClick={() => add(k)}>
                    {label}
                  </button>
                ))}
            </div>
          )}
          {undo && (
            <div className="panel forms-heading undo-notice" role="status">
              {undo.hidden ? 'Question hidden to preserve attempts.' : 'Question removed.'}
              <button className="text-action" type="button" onClick={restore}>
                Undo
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
