'use client'

import { useEffect, useRef, useState } from 'react'
import { parseQuizText, splitQuizBlocks } from '../../../../../lib/quiz-text'
import { readQuizPdf, scannedMessage } from '../../../../../lib/pdf-quiz'
import { appendQuizImport, beginQuizImport, discardQuizSource, previewQuizWord } from './import-actions'

async function upload({ url, type }, blob) {
  const result = await fetch(url, {
    method: 'PUT',
    body: blob,
    credentials: 'omit',
    redirect: 'error',
    headers: { 'content-type': type, 'x-upsert': 'false' },
  })
  if (!result.ok) throw new Error('Upload failed. Check your file and connection.')
}

function rowFor(block, number, picture) {
  const { questions, errors } = parseQuizText(block)
  const problem =
    errors[0]?.replace(/^Question 1: /, '') || (questions.length !== 1 ? 'Keep one question in this card.' : '')
  return { number, block, question: questions[0], picture, problem }
}

export function FileImport({ course, quiz, remaining, onClose }) {
  const [source, setSource] = useState(null)
  const [rows, setRows] = useState([])
  const [points, setPoints] = useState('')
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const focus = useRef(null)
  const chosen = rows.filter(r => !r.skip)
  const issues = chosen.filter(r => r.problem)
  const validPoints =
    Number(points) >= 0.01 &&
    Number(points) <= 1000 &&
    Math.abs(Math.round(Number(points) * 100) - Number(points) * 100) < 1e-6
  const excess = chosen.length > remaining
  const reasons = []
  if (!validPoints) reasons.push(['import-points', 'enter points per question'])
  if (!chosen.length && rows.length) reasons.push(['import-1', 'include at least one question'])
  if (excess) reasons.push(['import-' + chosen[remaining].number, 'skip ' + (chosen.length - remaining) + ' to fit this quiz'])
  for (const row of issues) reasons.push(['import-' + row.number, 'fix or skip Question ' + row.number])

  function jumpTo(event, id) {
    event.preventDefault()
    const target = event.currentTarget.closest('.import-review').querySelector('#' + id)
    const control = target.querySelector('textarea') || target.querySelector('button') || target
    control.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  useEffect(() => {
    if (source || error) focus.current?.focus()
    return undefined
  }, [source, error])
  useEffect(
    () => () => {
      if (source?.pdf) for (const url of Object.values(source.pictures)) URL.revokeObjectURL(url)
    },
    [source]
  )

  async function close() {
    if (source?.request) await discardQuizSource(quiz, source.request).catch(() => {})
    onClose()
  }

  async function read(file) {
    if (!file || busy) return
    setError('')
    if (!/\.(docx|pdf)$/i.test(file.name) || file.size > 20 * 1024 * 1024 || !file.size || file.name.length > 200) {
      setError('Choose a Word (.docx) or PDF file up to 20 MB.')
      return
    }
    setBusy('Reading questions…')
    let request
    try {
      const pdf = /\.pdf$/i.test(file.name)
      let parsed
      if (pdf) {
        const pdfjs = await import('pdfjs-dist/build/pdf.mjs')
        pdfjs.GlobalWorkerOptions.workerSrc = '/quiz-pdf.worker.mjs'
        parsed = await readQuizPdf(file, pdfjs)
      } else {
        const plan = await beginQuizImport(course, quiz, 'docx')
        if (plan.error) return setError(plan.error)
        request = plan.request
        await upload(plan.uploads[0], file)
        parsed = await previewQuizWord(course, quiz, request)
        if (parsed.error) {
          await discardQuizSource(quiz, request)
          return setError(parsed.error)
        }
      }
      const pictures = pdf
        ? Object.fromEntries(Object.entries(parsed.pictures).map(([key, blob]) => [key, URL.createObjectURL(blob)]))
        : parsed.pictures
      setSource({
        pdf,
        name: file.name,
        request,
        warnings: parsed.warnings,
        pictures,
        blobs: pdf ? parsed.pictures : null,
      })
      setRows(splitQuizBlocks(parsed.text).map((text, i) => rowFor(text, i + 1, pictures[i + 1])))
    } catch (err) {
      if (request) await discardQuizSource(quiz, request).catch(() => {})
      setError(
        err.message === scannedMessage ||
          /^(Choose a document|A quiz can have|Reduce the document|Upload failed)/.test(err.message)
          ? err.message
          : 'Could not read this file. Choose an unlocked Word or text PDF document.'
      )
    } finally {
      setBusy('')
    }
  }

  async function save() {
    if (busy || reasons.length || !chosen.length) return
    setError('')
    setBusy('Adding questions…')
    try {
      let request = source.request
      if (source.pdf) {
        const numbers = chosen.filter(r => r.picture).map(r => r.number)
        const plan = await beginQuizImport(course, quiz, 'pdf', numbers)
        if (plan.error) return setError(plan.error)
        request = plan.request
        for (let i = 0; i < numbers.length; i += 4) {
          await Promise.all(numbers.slice(i, i + 4).map(n => upload(plan.uploads[n], source.blobs[n])))
        }
      }
      const result = await appendQuizImport(
        course,
        quiz,
        request,
        source.name,
        chosen.map(row => ({
          number: row.number,
          block: row.block,
          picture: Boolean(row.picture),
          marks: Number(points),
        }))
      )
      if (result.error) return setError(result.error)
      window.location.reload()
    } catch {
      setError('The import was not confirmed. Reload the quiz before retrying.')
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="forms-column import-review">
      <header className="forms-heading">
        <h2>{source ? 'Preview import' : 'Import questions'}</h2>
        <button type="button" className="text-action" disabled={!!busy} onClick={close}>
          Cancel
        </button>
      </header>
      <div ref={focus} tabIndex={-1}>
        {error && (
          <p className="setup-errors" role="alert">
            {error}
          </p>
        )}
        {busy && <p role="status">{busy}</p>}
        {!source ? (
          <section className="panel">
            <h3>Word or PDF</h3>
            <p>Choose a .docx or text PDF up to 20 MB, 60 pages and 100 questions. PDFs stay on your device.</p>
            <p>
              Put one picture between the prompt and the choices. Type A) through E) in order and finish with ANSWER
              followed by a colon and the correct letters. Leave a blank line between questions.
            </p>
            <p>
              <a href="/worxana-quiz-template.docx" download>
                Download the Word or PDF import template
              </a>
            </p>
            <label>
              Choose Word or PDF
              <input
                type="file"
                accept=".pdf,.docx"
                disabled={!!busy}
                onChange={event => {
                  read(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
            </label>
          </section>
        ) : (
          <>
            <p>
              {source.name} · {chosen.length} selected
            </p>
            {source.warnings.map((text, i) => (
              <p className="notice" key={i}>
                {text}
              </p>
            ))}
            {issues.length > 0 && (
              <div className="setup-errors" role="alert">
                {issues.map(r => (
                  <p key={r.number}>
                    <a href={'#import-' + r.number} onClick={event => jumpTo(event, 'import-' + r.number)}>
                      Question {r.number}: {r.problem}
                    </a>
                  </p>
                ))}
              </div>
            )}
            <label>
              Points per question <small>Required</small>
              <input
                id="import-points"
                type="number"
                min=".01"
                max="1000"
                step=".01"
                value={points}
                onChange={e => setPoints(e.target.value)}
                disabled={!!busy}
              />
            </label>
            {!validPoints && (
              <p className="field-warning">Enter points from 0.01 to 1,000 with up to two decimal places.</p>
            )}
            {excess && <p className="field-warning">You can add {remaining} questions. Skip some to continue.</p>}
          </>
        )}
      </div>
      {rows.map((row, i) => (
        <section id={'import-' + row.number} key={row.number} className="panel forms-card">
          <div className="forms-heading">
            <strong>
              {row.number}. {row.skip ? 'Skipped' : row.question?.prompt || 'Check question text'}
            </strong>
            <button
              className="text-action"
              type="button"
              disabled={!!busy}
              onClick={() => setRows(rows.map((r, j) => (i === j ? { ...r, skip: !r.skip } : r)))}
            >
              {row.skip ? 'Include' : 'Skip'}
            </button>
          </div>
          {!row.skip && (
            <>
              {row.picture && (
                <img className="question-image" src={row.picture} alt={'Picture for question ' + row.number} />
              )}
              {row.question && (
                <ol type="A">
                  {row.question.choices.map((c, k) => (
                    <li key={k}>
                      {c}
                      {row.question.correct_choices.includes(k + 1) && <strong> ✓ Correct</strong>}
                    </li>
                  ))}
                </ol>
              )}
              {(editing === i || row.problem) && (
                <label>
                  Question, choices and answer
                  <textarea
                    rows={6}
                    value={row.block}
                    disabled={!!busy}
                    aria-invalid={Boolean(row.problem)}
                    onChange={e => {
                      setEditing(i)
                      setRows(rows.map((r, j) => (i === j ? rowFor(e.target.value, r.number, r.picture) : r)))
                    }}
                  />
                </label>
              )}
              {row.problem && <p className="field-warning">{row.problem}</p>}
              {!row.problem && (
                <button type="button" className="text-action" onClick={() => setEditing(editing === i ? null : i)}>
                  {editing === i ? 'Done' : 'Edit'}
                </button>
              )}
            </>
          )}
        </section>
      ))}
      {source && (
        <div className="forms-import-bar">
          <div className="import-reasons" id="import-reasons" role="status">
            {busy || (reasons.length > 0 && <>To add: {reasons.map(([id, label], index) => (
              <span key={label}>{index > 0 && ' · '}
                <a href={'#' + id} onClick={event => jumpTo(event, id)}>{label}</a>
              </span>
            ))}</>)}
          </div>
          <button
            type="button"
            className="button"
            aria-describedby="import-reasons"
            disabled={!!busy || reasons.length > 0}
            onClick={save}
          >
            Add {chosen.length} {chosen.length === 1 ? 'question' : 'questions'}
          </button>
        </div>
      )}
    </section>
  )
}
