'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { indiaLocalInput, isIsoDate } from '../lib/dates'
import { Icon } from './icons'

const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' })
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))
const toIsoDate = date => date.toISOString().slice(0, 10)

function shiftDay(iso, days) {
  const date = new Date(iso + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return toIsoDate(date)
}

function shiftMonth(iso, months) {
  const date = new Date(iso.slice(0, 7) + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + months)
  return toIsoDate(date)
}

export function DateField({ label, type = 'date', min, max, step, disabled, readOnly, ...props }) {
  const id = useId()
  const input = useRef(null)
  const trigger = useRef(null)
  const dialog = useRef(null)
  const focusDay = useRef(false)
  const focusInput = useRef(false)
  const [enhanced, setEnhanced] = useState(false)
  const [calendar, setCalendar] = useState(null)
  const [error, setError] = useState('')
  const timed = type === 'datetime-local'
  const earliest = min?.slice(0, 10) || '1000-01-01'
  const latest = max?.slice(0, 10) || '9999-12-31'
  const allowed = day => day >= earliest && day <= latest
  const clamp = day => day < earliest ? earliest : day > latest ? latest : day

  useEffect(() => setEnhanced(typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function'), [])

  useEffect(() => {
    if (!calendar) return
    if (!dialog.current.open) dialog.current.showModal()
    if (focusDay.current) {
      focusDay.current = false
      dialog.current.querySelector('button[tabindex="0"]')?.focus()
    }
  }, [calendar])

  function openCalendar() {
    const value = input.current.value
    const date = value.slice(0, 10)
    const today = indiaLocalInput(new Date()).slice(0, 10)
    focusDay.current = true
    focusInput.current = false
    setError('')
    setCalendar({ day: clamp(isIsoDate(date) ? date : today), selected: isIsoDate(date) ? date : null,
      hour: value.slice(11, 13) || '09', minute: value.slice(14, 16) || '00', today })
  }

  function changeDay(day, moveFocus = false) {
    focusDay.current = moveFocus
    setCalendar(current => ({ ...current, day: clamp(day) }))
  }

  function keyboard(event) {
    const day = event.target.dataset.day
    if (!day) return
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    if (offset) changeDay(shiftDay(day, offset), true)
    else if (event.key === 'PageUp' || event.key === 'PageDown') changeDay(shiftMonth(day, event.key === 'PageUp' ? -1 : 1), true)
    else return
    event.preventDefault()
  }

  function apply() {
    const control = input.current
    const previous = control.value
    const day = calendar.selected ?? calendar.day
    control.value = timed ? day + 'T' + calendar.hour + ':' + calendar.minute : day
    if (!control.value || !control.validity.valid) {
      setError(control.validationMessage || 'Choose a valid date.')
      control.value = previous
      return
    }
    control.dispatchEvent(new Event('input', { bubbles: true }))
    control.dispatchEvent(new Event('change', { bubbles: true }))
    focusInput.current = true
    dialog.current.close()
  }

  const firstOfMonth = calendar && calendar.day.slice(0, 7) + '-01'
  const start = firstOfMonth && (new Date(firstOfMonth + 'T00:00:00Z').getUTCDay() + 6) % 7
  const monthEnd = firstOfMonth && new Date(firstOfMonth + 'T00:00:00Z')
  const last = monthEnd && new Date(monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0)).getUTCDate()
  return <div className="date-field">
    <label htmlFor={id}>{label}</label>
    <div className="date-input">
      <input {...props} id={id} ref={input} type={type} min={min} max={max} step={step} disabled={disabled} readOnly={readOnly} />
      {enhanced && <button ref={trigger} type="button" className="calendar-trigger" aria-label={'Open calendar for ' + label}
        aria-haspopup="dialog" disabled={disabled || readOnly} onClick={openCalendar}><Icon name="calendar" /></button>}
    </div>
    {calendar && <dialog ref={dialog} className="glass-calendar" aria-labelledby={id + '-calendar'}
      onClose={() => {
        setCalendar(null)
        if (focusInput.current) input.current?.focus()
        else trigger.current?.focus()
      }}>
      <h2 id={id + '-calendar'}>{label}</h2>
      <div className="calendar-month">
        <button type="button" aria-label="Previous month" disabled={firstOfMonth.slice(0, 7) <= earliest.slice(0, 7)}
          onClick={() => changeDay(shiftMonth(firstOfMonth, -1))}><Icon name="chevronLeft" /></button>
        <p aria-live="polite">{monthFormat.format(new Date(firstOfMonth + 'T00:00:00Z'))}</p>
        <button type="button" aria-label="Next month" disabled={firstOfMonth.slice(0, 7) >= latest.slice(0, 7)}
          onClick={() => changeDay(shiftMonth(firstOfMonth, 1))}><Icon name="chevronRight" /></button>
      </div>
      <div className="calendar-days" onKeyDown={keyboard}>
        {weekdays.map(day => <span aria-hidden="true" key={day}>{day}</span>)}
        {Array.from({ length: start }, (_, index) => <span aria-hidden="true" key={'offset-' + index} />)}
        {Array.from({ length: last }, (_, index) => {
          const day = firstOfMonth.slice(0, 8) + String(index + 1).padStart(2, '0')
          return <button key={day} type="button" data-day={day} disabled={!allowed(day)}
            tabIndex={day === calendar.day ? 0 : -1}
            aria-label={dayFormat.format(new Date(day + 'T00:00:00Z'))}
            aria-pressed={day === calendar.selected} aria-current={day === calendar.today ? 'date' : undefined}
            onClick={() => {
              setError('')
              setCalendar(current => ({ ...current, day, selected: day }))
            }}>{index + 1}</button>
        })}
      </div>
      {timed && <div className="calendar-time">
        <div><label htmlFor={id + '-hour'}>Hour (24-hour)</label>
          <select id={id + '-hour'} value={calendar.hour} onChange={event => setCalendar(current => ({ ...current, hour: event.target.value }))}>
            {hours.map(hour => <option key={hour}>{hour}</option>)}
          </select>
        </div>
        <div><label htmlFor={id + '-minute'}>Minute</label>
          <select id={id + '-minute'} value={calendar.minute} onChange={event => setCalendar(current => ({ ...current, minute: event.target.value }))}>
            {minutes.map(minute => <option key={minute}>{minute}</option>)}
          </select>
        </div>
      </div>}
      {error && <p role="alert">{error}</p>}
      <div className="calendar-actions">
        <button type="button" className="button secondary" onClick={() => dialog.current.close()}>Cancel</button>
        <button type="button" className="button" onClick={apply}>{timed ? 'Use date and time' : 'Use date'}</button>
      </div>
    </dialog>}
  </div>
}
