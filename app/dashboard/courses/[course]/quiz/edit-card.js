'use client'

import { useRef } from 'react'
import { newCard, types } from '../../../../../lib/quiz-card'
import { QuizPicture } from '../../../../quiz-question'

export function EditCard({ card: q, index, total, atLimit, errors, change, copy, remove, move, survey, busy }) {
  const file = useRef(null)
  const options = q.kind === 'single' || q.kind === 'multiple'
  const choice = options || q.kind === 'true_false'
  const warning = key =>
    errors[key] && (
      <p role="alert" className="field-warning" id={'warn-' + key}>
        {errors[key]}
      </p>
    )
  const field = key => ({
    'aria-invalid': !!errors[key],
    'aria-describedby': errors[key] ? 'warn-' + key : undefined,
    name: key,
    value: q[key] ?? '',
    onChange: e => change({ [key]: e.target.value }),
  })
  const required = <small className="required-note">Required</small>
  function toggleCorrect(n) {
    const list = q.correct_choices
    change({
      correct_choices: list.includes(n) ? list.filter(v => v !== n) : q.kind === 'multiple' ? [...list, n] : [n],
    })
  }
  async function picture(image) {
    if (!image) return
    if (image.size > 2097152 || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(image.type))
      return change({ imageError: 'Choose a PNG, JPEG, GIF or WebP picture up to 2 MB.' })
    const reader = new FileReader()
    reader.onload = () =>
      change({ pendingImage: reader.result, picture: reader.result, image_path: null, imageError: '' })
    reader.onerror = () => change({ imageError: 'Choose the picture again.' })
    reader.readAsDataURL(image)
  }
  function switchType(kind) {
    const fresh = newCard(kind, q.id, q.position)
    change({
      kind,
      choices: fresh.choices,
      correct_choices: [],
      number_answer: '',
      number_tolerance: '',
      model_answer: '',
    })
  }
  return (
    <>
      <div className="forms-heading">
        <strong>Question {index + 1}</strong>
        <div className="card-toolbar">
          <button type="button" disabled={busy || atLimit} onClick={copy}>
            Copy
          </button>
          <button type="button" disabled={busy} onClick={remove}>
            Delete
          </button>
          <button type="button" disabled={busy || !index} onClick={() => move(-1)}>
            Move up
          </button>
          <button type="button" disabled={busy || index === total - 1} onClick={() => move(1)}>
            Move down
          </button>
        </div>
      </div>
      <label>
        Question text {required}
        <textarea rows={2} maxLength={1000} {...field('prompt')} />
      </label>
      {warning('prompt')}
      {q.picture && <QuizPicture src={q.picture} number={index + 1} />}
      <div className="card-toolbar">
        <input
          hidden
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          aria-label="Question picture"
          onChange={e => {
            picture(e.target.files[0])
            e.target.value = ''
          }}
        />
        <button type="button" onClick={() => file.current.click()}>
          {q.picture ? 'Replace picture' : 'Add picture'}
        </button>
        {(q.picture || errors.picture) && (
          <button
            type="button"
            onClick={() => change({ picture: null, pendingImage: null, image_path: null, imageError: '' })}
          >
            Remove picture
          </button>
        )}
      </div>
      {warning('picture')}
      <div className="forms-pair">
        <label>
          Question type
          <select value={options ? 'single' : q.kind} onChange={e => switchType(e.target.value)}>
            {Object.entries(types)
              .filter(([key]) => !survey || key !== 'number')
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
          {warning('kind')}
        </label>
        <label>
          Points {required}
          <input type="number" min=".01" max="1000" step=".01" {...field('marks')} />
          {warning('marks')}
        </label>
      </div>
      {choice && (
        <>
          <div className="forms-heading">
            <strong>Choices</strong>
            {options && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  role="switch"
                  checked={q.kind === 'multiple'}
                  onChange={e =>
                    change({
                      kind: e.target.checked ? 'multiple' : 'single',
                      correct_choices: q.correct_choices.length > 1 ? [] : q.correct_choices,
                    })
                  }
                />
                Multiple answers
              </label>
            )}
          </div>
          {q.choices.map((option, i) => (
            <div key={i}>
              <div className="answer-row">
                {options ? (
                  <input
                    value={option}
                    aria-label={'Choice ' + (i + 1)}
                    maxLength={300}
                    aria-invalid={!!errors['choice' + i]}
                    onChange={e => change({ choices: q.choices.map((v, j) => (i === j ? e.target.value : v)) })}
                  />
                ) : (
                  <strong>{option}</strong>
                )}
                {!survey && (
                  <button
                    type="button"
                    aria-pressed={q.correct_choices.includes(i + 1)}
                    aria-label={'Correct answer ' + (i + 1)}
                    onClick={() => toggleCorrect(i + 1)}
                  >
                    ✓ <span>Correct answer</span>
                  </button>
                )}
                {options && (
                  <button
                    type="button"
                    aria-label={'Remove choice ' + (i + 1)}
                    disabled={q.choices.length <= 2}
                    onClick={() =>
                      change({
                        choices: q.choices.filter((_, j) => j !== i),
                        correct_choices: q.correct_choices.filter(v => v !== i + 1).map(v => (v > i + 1 ? v - 1 : v)),
                      })
                    }
                  >
                    ×
                  </button>
                )}
              </div>
              {warning('choice' + i)}
            </div>
          ))}
          {warning('choices')}
          {warning('correct')}
          {options && q.choices.length < 5 && (
            <button className="text-action" type="button" onClick={() => change({ choices: [...q.choices, ''] })}>
              + Add option
            </button>
          )}
        </>
      )}
      {q.kind === 'number' && (
        <div className="forms-pair">
          {[
            ['number_answer', 'Answer'],
            ['number_tolerance', 'Allowed tolerance'],
          ].map(([key, label]) => (
            <label key={key}>
              {label} {required}
              <input type="number" step="any" {...field(key)} />
              {warning(key)}
            </label>
          ))}
        </div>
      )}
      {q.kind === 'short_text' && (
        <label>
          Model answer
          <textarea rows={2} maxLength={2000} {...field('model_answer')} />
          {warning('model_answer')}
        </label>
      )}
      <label>
        Explanation
        <textarea rows={2} maxLength={2000} {...field('explanation')} />
        {warning('explanation')}
      </label>
      <label className="inline-check">
        <input type="checkbox" checked={!q.active} onChange={e => change({ active: !e.target.checked })} />
        Hide from learners
      </label>
    </>
  )
}
