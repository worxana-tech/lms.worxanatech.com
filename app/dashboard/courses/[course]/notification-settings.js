import { Options, YES_NO, boolValue } from '../../rule-controls'
import { saveNotifications } from '../settings-actions'
import { noticeRules } from '../settings-groups'

const notices = {
  saved: 'Notification settings saved.',
  invalid: 'Choose 5 to 1,440 minutes for class reminders and 1 to 60 days for access warnings when enabled.',
  blocked: 'This course is published. Keep each notification set to Yes or No.',
  error: 'The settings could not be saved. Try again.',
}

export function NotificationSettings({ course, status }) {
  const count = noticeRules.filter(([field]) => course[field] != null).length
  return <section className="panel editor-panel notification-settings">
    <div className="editor-heading"><h2>Notifications</h2>
      <span className="quiz-chip" data-tone={count === 5 ? 'good' : 'accent'}>{count} of 5 chosen</span>
    </div>
    <p>These notices appear only in the learner’s notification bell.</p>
    {Object.hasOwn(notices, status) && <p className="notice" role="status">{notices[status]}</p>}
    <form noValidate action={saveNotifications.bind(null, course.id)}>
      {noticeRules.map(([name, label, extra, title, min, max]) => <div className="notice-rule" key={name}>
        <Options name={name} options={YES_NO} legend={label} value={boolValue(course[name])} />
        {extra && <label data-show={name}>{title} ({min}–{max})
          <input type="number" name={extra} min={min} max={max} step="1" defaultValue={course[extra] ?? ''} />
        </label>}
      </div>)}
      <p className="hint">Learners always get submission receipts, confirmation when answers are waiting to be marked and extra attempt notices.</p>
      <button className="button">Save notifications</button>
    </form>
  </section>
}
