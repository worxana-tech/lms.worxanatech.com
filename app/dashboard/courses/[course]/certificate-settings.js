import Link from 'next/link'
import { Icon } from '../../../icons'
import { Options, SetupRing, YES_NO, boolValue } from '../../rule-controls'
import { saveCertificateSettings } from '../certificate-actions'
import { certificateChecklist } from '../certificate-rules'
import { courseLength } from '../../../course-length'

export const CERTIFICATE_NOTICES = {
  saved: 'Certificate settings saved. They apply to certificates issued from now on; certificates already issued keep what they show.',
  invalid: 'Check the highlighted values: percentages are whole numbers from 0 to 100 and expiry is 1 to 120 months.',
  'invalid-grades': 'Each grade needs a name and a different minimum score from 0 to 100.',
  'invalid-signature': 'Choose a PNG or JPEG signature image up to 1 MB.',
  unprintable: 'Text printed on the certificate must use Latin letters, numbers and common punctuation.',
  blocked: 'This course is published, so every certificate rule must stay chosen. Unpublish the course first to clear a rule.',
  error: 'The settings could not be saved. Try again.',
}

export function CertificateSettings({ course, signatureUrl, pending, status }) {
  const checklist = certificateChecklist(course)
  const done = checklist.filter(item => item.done).length
  const grades = Array.isArray(course.certificate_grades) ? course.certificate_grades : []
  const minMode = course.certificate_min_score === null ? '' : Number(course.certificate_min_score) > 0 ? 'at_least' : 'none'
  const expiry = course.certificate_valid_months === null ? '' : course.certificate_valid_months > 0 ? 'months' : 'never'
  return <div className="certificate-editor">
    {CERTIFICATE_NOTICES[status] && <p className="notice" role="status">{CERTIFICATE_NOTICES[status]}</p>}
    <section className="panel quiz-overview" aria-labelledby="certificate-overview">
      <div className="quiz-overview-main">
        <p className="quiz-overview-kicker">
          <span className="quiz-chip" data-tone={course.certificate_enabled ? 'good' : 'muted'}>
            {course.certificate_enabled === true ? 'Awards a certificate' : course.certificate_enabled === false ? 'No certificate' : 'Not set up'}
          </span>
        </p>
        <h2 id="certificate-overview">Certificate</h2>
        <SetupRing done={done} total={checklist.length} />
      </div>
      {pending > 0 && <div className="quiz-overview-actions">
        <Link className="button secondary" href="/dashboard/certificate-requests"><Icon name="award" />{pending} waiting for approval</Link>
      </div>}
      {done < checklist.length && <details className="quiz-checklist" open>
        <summary>Setup checklist · {checklist.length - done} left</summary>
        <ul>{checklist.map(item => <li key={item.label} data-done={item.done || undefined}>
          <Icon name={item.done ? 'circleCheck' : 'clock'} /><span>{item.label}</span><small>Certificate</small>
        </li>)}</ul>
      </details>}
    </section>

    <form action={saveCertificateSettings.bind(null, course.id)} className="quiz-settings certificate-settings">
      {course.status === 'published' && <p className="notice">This course is live. Changes apply to certificates issued after you save.</p>}
      <section className="panel rule-section" aria-labelledby="cert-award">
        <h3 id="cert-award">Award</h3>
        <Options name="certificate_enabled" value={boolValue(course.certificate_enabled)} legend="Does this course award a certificate?"
          options={[['yes', 'Yes', 'Learners earn a certificate by meeting the rules below'], ['no', 'No', 'Nothing is issued for this course']]} />
      </section>

      <section className="panel rule-section" aria-labelledby="cert-requirements" data-show="awards">
        <h3 id="cert-requirements">What learners must complete</h3>
        <div className="rule-row">
          <label>Lessons completed (%)
            <input name="certificate_lessons" type="number" min={0} max={100} step={1} defaultValue={course.certificate_lessons ?? ''} />
            <small className="rule-hint">0 means lessons are not required.</small></label>
          <label>Live sessions attended (%)
            <input name="certificate_attendance" type="number" min={0} max={100} step={1} defaultValue={course.certificate_attendance ?? ''} />
            <small className="rule-hint">0 means attendance is not required.</small></label>
        </div>
        <Options name="certificate_quiz" value={course.certificate_quiz} legend="Quizzes" options={[
          ['none', 'No quiz needed'],
          ['required', 'Pass the final quiz', 'The course must have a published final quiz'],
          ['all', 'Pass every graded quiz', 'Practice quizzes and surveys never count'],
          ['if_configured', 'Pass the final quiz once one is published', 'Until then, no quiz is needed'],
        ]} />
        <div data-show="quizrule">
          <Options name="min_score_mode" value={minMode} legend="Minimum score"
            hint="Separate from each quiz’s pass mark. Checked on every quiz the certificate needs."
            options={[['none', 'No minimum', 'Passing is enough'], ['at_least', 'At least a set score']]} />
          <label data-show="minscore">Minimum score (%)
            <input name="certificate_min_score" type="number" min={1} max={100} step="0.5"
              defaultValue={Number(course.certificate_min_score) > 0 ? Number(course.certificate_min_score) : ''} /></label>
        </div>
      </section>

      <section className="panel rule-section" aria-labelledby="cert-issue" data-show="awards">
        <h3 id="cert-issue">Issuing and expiry</h3>
        <Options name="certificate_issue" value={course.certificate_issue} legend="How is the certificate issued?" options={[
          ['auto', 'Automatically', 'As soon as every requirement is met'],
          ['claim', 'Learner claims it', 'A Claim certificate button appears once the requirements are met'],
          ['approve', 'Staff approve each one', 'Learners request it; an Admin or Super Admin approves it under Certificate requests'],
        ]} />
        <Options name="expiry_mode" value={expiry} legend="Does the certificate expire?"
          options={[['never', 'Never expires'], ['months', 'Expires after a set time']]} />
        <label data-show="expires">Valid for (months)
          <input name="certificate_valid_months" type="number" min={1} max={120} step={1}
            defaultValue={course.certificate_valid_months > 0 ? course.certificate_valid_months : ''} /></label>
      </section>

      <section className="panel rule-section" aria-labelledby="cert-content" data-show="awards">
        <h3 id="cert-content">What the certificate shows</h3>
        <Options name="certificate_result_display" value={course.certificate_result_display} legend="Score or grade"
          hint="The score is the learner’s counted result on the quizzes the certificate needs, or the average of all graded quizzes."
          options={[['none', 'Neither'], ['score', 'Score'], ['grade', 'Grade'], ['both', 'Score and grade']]} />
        <fieldset className="rule" data-show="grades">
          <legend>Grade bands</legend>
          <p className="rule-hint">The learner gets the highest band their score reaches. Leave rows empty to remove them.</p>
          <div className="grade-bands">
            <span aria-hidden="true">Grade name</span><span aria-hidden="true">From score (%)</span>
            {[0, 1, 2, 3, 4, 5].map(index => <div key={index} className="grade-band">
              <input name={`grade_label_${index}`} maxLength={40} aria-label={`Grade ${index + 1} name`} placeholder={index === 0 ? 'Distinction' : ''}
                defaultValue={grades[index]?.label ?? ''} />
              <input name={`grade_min_${index}`} type="number" min={0} max={100} step="0.5" aria-label={`Grade ${index + 1} starts at`}
                placeholder={index === 0 ? '85' : ''} defaultValue={grades[index]?.min ?? ''} />
            </div>)}
          </div>
        </fieldset>
        <Options name="certificate_show_hours" value={boolValue(course.certificate_show_hours)} legend="Show course hours"
          hint={course.duration_minutes ? `This course lasts ${courseLength(course.duration_minutes)}.` : 'Add the course duration in Course settings to show hours.'}
          options={YES_NO} />
        <div className="rule-row">
          <label>Signatory name <span className="optional">optional</span>
            <input name="certificate_signatory_name" maxLength={80} defaultValue={course.certificate_signatory_name ?? ''} /></label>
          <label>Signatory title <span className="optional">optional</span>
            <input name="certificate_signatory_title" maxLength={80} defaultValue={course.certificate_signatory_title ?? ''} /></label>
        </div>
        <div className="signature-field">
          {signatureUrl && <figure><img src={signatureUrl} alt="Current signature" /><figcaption>Current signature</figcaption></figure>}
          <label>{signatureUrl ? 'Replace signature image' : 'Signature image'} <span className="optional">optional</span>
            <input name="signature" type="file" accept="image/png,image/jpeg" />
            <small className="rule-hint">PNG or JPEG up to 1 MB. A transparent PNG looks best.</small></label>
          {signatureUrl && <label className="inline-check"><input type="checkbox" name="remove_signature" /> Remove the signature</label>}
        </div>
        <label>Custom line <span className="optional">optional</span>
          <input name="certificate_note" maxLength={160} defaultValue={course.certificate_note ?? ''}
            placeholder="For example: Delivered in partnership with …" /></label>
      </section>
      <div className="quiz-save-bar"><button className="button">Save certificate settings</button></div>
    </form>
  </div>
}
