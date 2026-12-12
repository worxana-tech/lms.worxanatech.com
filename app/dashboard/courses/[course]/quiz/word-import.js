'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { importWordQuiz, previewWordQuiz } from './actions'

export function WordQuizImport({ course, quiz, published, demoPreview, demoImport }) {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [mode, setMode] = useState('append')
  const [marks, setMarks] = useState('')
  const [busy, startTransition] = useTransition()
  const router = useRouter()
  const errors = result?.errors ?? preview?.errors ?? []

  function run(action) {
    if (!file || busy) return
    startTransition(async () => {
      const data = new FormData()
      data.set('document', file)
      setResult(null)
      try {
        if (action === 'preview') {
          setPreview(await (demoPreview || previewWordQuiz)(course, data))
        } else {
          data.set('importMode', mode)
          data.set('marks', marks)
          if (quiz) data.set('quiz', quiz)
          data.set('requestId', preview.requestId)
          data.set('digest', preview.digest)
          const saved = await (demoImport || importWordQuiz)(course, data)
          setResult(saved)
          if (saved.imported) {
            setPreview(null)
            if (!demoImport) router.refresh()
          }
        }
      } catch {
        setResult({ errors: ['The file could not be processed. Please try again.'] })
      }
    })
  }

  return <section className="panel editor-panel" aria-labelledby="word-quiz-title">
    <h2 id="word-quiz-title">Import questions from Word</h2>
    <p><a href="/worxana-quiz-template.docx" download>Download the Word template</a>. Upload a .docx file up to 2 MB.</p>
    {published && <p className="notice">Unpublish the quiz before importing questions.</p>}
    <label>Word document<input type="file" accept=".doc,.docx" disabled={published || busy} onChange={event => {
      setFile(event.target.files?.[0] ?? null)
      setPreview(null)
      setResult(null)
    }} /></label>
    <button className="button" type="button" onClick={() => run('preview')} disabled={!file || busy || published}>Preview questions</button>
    <div aria-live="polite">
      {busy && <p role="status">Processing the Word document…</p>}
      {result?.imported > 0 && <p role="status">{result.imported} {result.imported === 1 ? 'question imported' : 'questions imported'}.</p>}
      {errors.length > 0 && <ul className="notice" aria-label="Import problems">{errors.map(error => <li key={error}>{error}</li>)}</ul>}
      {preview?.warnings?.length > 0 && <ul className="notice" aria-label="Import warnings">
        {preview.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>}
    </div>
    {result?.questions?.length > 0 && <div><h3>Imported demo questions</h3>
      <ol>{result.questions.map(question => <li key={question.number}>{question.prompt}
        <ul>{question.choices.map((choice, index) => <li key={index}>{choice}
          {question.correct_choices.includes(index + 1) && ' (Correct)'}</li>)}</ul>
      </li>)}</ol>
    </div>}
    {preview?.questions?.length > 0 && <>
      <h3>Questions in {preview.name}</h3>
      <ol className="word-questions">{preview.questions.map(question => <li key={question.number} value={question.number}>
        <p>{question.prompt}</p>
        <ol type="A">{question.choices.map((choice, index) => <li key={choice}>
          {question.correct_choices.includes(index + 1) ? <strong>{choice} (Correct)</strong> : choice}
        </li>)}</ol>
      </li>)}</ol>
      <label>Marks for each question<input type="number" min={0.25} max={1000} step="0.25" value={marks}
        onChange={event => setMarks(event.target.value)} disabled={busy} required /></label>
      <label>Import method<select value={mode} onChange={event => setMode(event.target.value)} disabled={busy}>
        <option value="append">Add after the existing questions</option>
        <option value="replace">Replace all existing questions</option>
      </select></label>
      <button className="button" type="button" onClick={() => run('import')} disabled={busy || published || preview.errors.length > 0 || !(Number(marks) > 0)}>
        {mode === 'replace' ? 'Replace questions with this import' : 'Import questions'}
      </button>
    </>}
  </section>
}
