'use client'

import Link from 'next/link'
import { useState } from 'react'

export function CaseQuestion({ item, next }) {
  const [choice, setChoice] = useState(null)
  const [checked, setChecked] = useState(null)
  const correct = checked === item.answer
  function submit(event) {
    event.preventDefault()
    if (choice !== null) setChecked(choice)
  }
  return <form className="case-question panel" onSubmit={submit}>
    <fieldset>
      <legend>{item.question}</legend>
      {item.choices.map(([label], index) => <label key={label} className="case-option">
        <input type="radio" name="decision" value={index} required checked={choice === index}
          onChange={() => { setChoice(index); setChecked(null) }} />
        <span>{label}</span>
      </label>)}
    </fieldset>
    <button type="submit" className="button" disabled={choice === null || checked !== null}>Check my decision</button>
    <div role="status" aria-live="polite">{checked !== null && <div className="case-feedback">
      <strong>{correct ? 'Good call.' : 'Consider another approach.'}</strong>
      <p>{item.choices[checked][1]}</p>
      {correct && next && <Link href={`/practice/${next.slug}`}>Try the next case →</Link>}
      {correct && !next && <Link href="/#practice">Back to the practice desk →</Link>}
      {!correct && <p>Choose another answer and check it again.</p>}
    </div>}</div>
  </form>
}
