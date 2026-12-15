// Shared controls for admin rule editors (quizzes, certificates).
// Radios start unchecked when a rule has not been chosen yet, so nothing is preset.

export function SetupRing({ done, total }) {
  const share = total ? done / total : 0
  return <div className="setup-ring" role="img" aria-label={`${done} of ${total} setup items done`}>
    <svg viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="15.5" className="setup-ring-track" />
      <circle cx="18" cy="18" r="15.5" className="setup-ring-fill" pathLength="100" strokeDasharray={`${share * 100} 100`} />
    </svg>
    <p><strong>{done} of {total}</strong> setup items done</p>
  </div>
}

export const boolValue = value => value === true ? 'yes' : value === false ? 'no' : ''

export const YES_NO = [['yes', 'Yes'], ['no', 'No']]

export function Options({ name, value, options, legend, hint, show, invalid, inputId, onChange, required }) {
  return <fieldset className="rule" data-show={show} data-invalid={invalid || undefined}>
    <legend>{legend}</legend>
    {hint && <p className="rule-hint">{hint}</p>}
    <div className="rule-options">{options.map(([option, label, detail], index) => <label key={option} className="rule-option">
      <input type="radio" name={name} value={option} id={index === 0 ? inputId : undefined} required={required}
        aria-invalid={invalid || undefined} aria-describedby={invalid && inputId ? inputId + '-error' : undefined}
        {...(onChange ? { checked: value === option, onChange: () => onChange(name, option) } : { defaultChecked: value === option })} />
      <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
    </label>)}</div>
  </fieldset>
}
