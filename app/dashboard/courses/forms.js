import { DateField } from '../../date-field'
import { grantAccess, recordAttendance, saveCourse, saveCourseCommerce, saveLesson, saveLessonCommerce, uploadHandout } from './actions'
import { indiaLocalInput } from '../../../lib/dates'

export const messages = {
  saved: 'Changes saved.',
  'invalid-picture': 'Choose a PNG, JPEG or WebP picture up to 2 MB.',
  'picture-error': 'The picture could not be uploaded. Try again.',
  granted: 'The learner has access to this course.',
  invalid: 'Check the fields and try again.',
  'invalid-link': 'Use a Google Drive or Google Meet link in the matching field.',
  'invalid-pdf': 'Choose a PDF up to 4 MB.',
  'grant-error': 'Access could not be granted. The course must be published and your account must have approval permission.',
  'learner-missing': 'No verified learner account matched that email.',
  'attendance-error': 'Check that the learner is enrolled and the published Meet session has started.',
  'attendance-saved': 'Attendance recorded.',
  'lesson-lifecycle-error': 'Lessons with a publication, handout or learning history can be archived.',
  'drive-confirmation-error': 'The lesson was saved. Review and confirm Drive sharing for the recording again.',
  'special-sold': 'Archive this special lesson if it has already been ordered.',
  'special-used': 'Learners have progress or attendance on this lesson. Create a new special lesson instead.',
  blocked: 'Finish the required items in Setup before publishing.',
  copied: 'Settings copied. Review the setup checklist before publishing.',
  'copied-cleanup': 'Settings copied. Ask a Super Admin to check the previous signature file before removing it.',
  'copy-blocked': 'Copying would leave required settings missing on a published course. Finish the source settings or copy fewer groups.',
  'copy-changed': 'The settings changed after your preview. Review them again before copying.',
  'copy-invalid': 'Settings could not be copied. Check the source and groups and try again.',
  'copy-image': 'Could not copy the signature image. The course settings are unchanged.',
  'copy-orders': 'Close or approve open orders before switching to batches.',
  'copy-cleanup': 'Copy failed. Ask a Super Admin to check for an unused signature upload.',
  'session-end': 'A live session needs an end time after its start time.',
  'batch-special': 'A special lesson is for every batch. Choose “Every batch” or untick “Special paid lesson”.',
  'batch-required': 'Choose the learner’s batch.',
  error: 'The change could not be saved. Please try again.',
}

export function StudioNotice({ status }) {
  if (typeof status !== 'string' || !Object.hasOwn(messages, status)) return null
  return <p className="notice" role="status">{messages[status]}</p>
}

export function CourseForm({ course, ready = false }) {
  return <form action={saveCourse.bind(null, course?.id ?? null)}>
    <fieldset>
      <legend>Course basics</legend>
      <label>Course title<input name="title" required maxLength={150} defaultValue={course?.title} /></label>
      <label>Summary<textarea name="summary" rows={4} maxLength={2000} defaultValue={course?.summary} /></label>
      <div className="workspace-columns">
        <label>Category<input name="category" maxLength={100} defaultValue={course?.category} /></label>
        <label>Level<select name="level" defaultValue={course?.level ?? ''}>
          <option value="">Unspecified</option><option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
        </select></label>
        <label>Instructor<input name="instructor" maxLength={150} defaultValue={course?.instructor} /></label>
      </div>
    </fieldset>
    <fieldset>
      <legend>Course content</legend>
      <label>Full description<textarea name="description" rows={5} maxLength={12000} defaultValue={course?.description} /></label>
      <label>Prerequisites<textarea name="prerequisites" rows={3} maxLength={4000} defaultValue={course?.prerequisites} /></label>
      <label>Learning outcomes<textarea name="outcomes" rows={3} maxLength={4000} defaultValue={course?.outcomes} /></label>
      <label>Course picture<input type="file" name="picture" accept="image/png,image/jpeg,image/webp" />
        <small className="hint">PNG, JPEG or WebP, up to 2 MB. Leave empty to keep the current picture.</small></label>
      {course?.thumbnail_url && <img className="picture-preview" src={course.thumbnail_url} alt="Current course picture" />}
    </fieldset>
    <fieldset>
      <legend>Publishing</legend>
      <label>Status<select name="status" defaultValue={course?.status ?? 'draft'}>
        <option value="draft">Draft</option>
        <option value="published" disabled={!ready && course?.status !== 'published'}>Published{!ready && course?.status !== 'published' ? ' · Finish setup first' : ''}</option>
        <option value="unpublished">Unpublished</option>
        <option value="archived">Archived</option>
      </select></label>
      {!ready && course?.status !== 'published' && <p className="hint">Finish setup first to enable publishing.</p>}
    </fieldset>
    <button className="button">{course ? 'Save course' : 'Create course'}</button>
  </form>
}

export function CourseCommerceForm({ course }) {
  return <form action={saveCourseCommerce.bind(null, course.id)}>
    <label>Course price in INR<input name="price" type="number" min={1} max={1000000} step="0.01"
      defaultValue={course.price_paise == null ? '' : course.price_paise / 100} /></label>
    <label className="inline-check"><input name="free" type="checkbox" defaultChecked={course.free_enrolment} /> Allow free enrolment</label>
    <p className="hint">Leave the price empty for a free or staff-enrolled course.</p>
    <p className="hint">Set how long access lasts on the Schedule tab.</p>
    <label>Returning-learner price<select name="returningKind" defaultValue={course.returning_price_kind ?? ''}>
      <option value="">Use the normal price</option><option value="fixed">Fixed price in INR</option>
      <option value="percent">Percentage off the normal price</option>
    </select></label>
    <label>Returning price or percentage<input name="returningValue" type="number" min={0} step="0.01" max={1000000}
      defaultValue={course.returning_price_value == null ? '' : course.returning_price_value / 100} /></label>
    <label>Reason<textarea name="reason" rows={2} maxLength={500} required /></label>
    <button className="button">Save course pricing</button>
  </form>
}

export function SpecialLessonCommerceForm({ course, lesson }) {
  return <form className="subsection" action={saveLessonCommerce.bind(null, course, lesson.id)}>
    <h3>Special lesson pricing and access</h3>
    <label>Price in INR<input name="price" type="number" min={1} max={1000000} step="0.01" required
      defaultValue={lesson.special_price_paise == null ? '' : lesson.special_price_paise / 100} /></label>
    <label>Access period in days<input type="number" name="accessDays" min={1} max={3650} required
      defaultValue={lesson.special_access_days} /></label>
    <label>Reason<textarea name="reason" rows={2} maxLength={500} required /></label>
    <button className="button">Save special lesson pricing</button>
  </form>
}

export function LessonForm({ course, lesson, position, release, batches }) {
  return <form action={saveLesson.bind(null, course, lesson?.id ?? null)}>
    <label>Lesson title<input name="title" required maxLength={150} defaultValue={lesson?.title} /></label>
    <label className="inline-check"><input name="special" type="checkbox" defaultChecked={lesson?.is_special ?? false} /> Special paid lesson</label>
    <label>Module<input name="module" maxLength={150} defaultValue={lesson?.module_title} /></label>
    {batches && <>
      <input type="hidden" name="batchMode" value="on" />
      <label>Who sees this lesson<select name="batch" defaultValue={lesson?.batch_id ?? ''}>
        <option value="">Every batch</option>
        {batches.map(batch => <option key={batch.id} value={batch.id}>Only {batch.name}</option>)}
        {lesson?.batch_id && !batches.some(batch => batch.id === lesson.batch_id) && <option value={lesson.batch_id}>Only an archived batch</option>}
      </select></label>
      <p className="hint">Use one batch for its own live classes and recordings. Special lessons are always for every batch.</p>
    </>}
    <label>Order<input name="position" type="number" min={1} max={9999} required defaultValue={lesson?.position ?? position} /></label>
    <label>Lesson text<textarea name="body" rows={5} maxLength={20000} defaultValue={lesson?.body} /></label>
    <p className="hint">Use Markdown for headings, lists, links, images and code blocks.</p>
    <label>Google Drive video<input name="drive" type="url" defaultValue={lesson?.drive_url ?? ''} /></label>
    <label className="inline-check"><input name="driveRestricted" type="checkbox" />
      Drive access is set to Restricted and shared with eligible learners</label>
    <p className="hint">{lesson?.drive_restricted ? 'The current link is confirmed. Confirm again after replacing it.' : 'Required to show a recording on a paid course.'}</p>
    <label>Google Meet session<input name="meet" type="url" defaultValue={lesson?.meet_url ?? ''} /></label>
    <DateField label="Session starts (IST)" name="session" type="datetime-local" defaultValue={indiaLocalInput(lesson?.session_starts_at)} />
    <DateField label="Session ends (IST)" name="sessionEnd" type="datetime-local" defaultValue={indiaLocalInput(lesson?.session_ends_at)} />
    <p className="hint">A live session needs both a start and an end time.</p>
    <input type="hidden" name="releaseMode" value={release ?? ''} />
    {release === 'date' && <>
      <DateField label="Opens for learners (IST)" name="releaseAt" type="datetime-local" defaultValue={indiaLocalInput(lesson?.release_at)} />
      <p className="hint">Leave empty to open it as soon as learners enrol. Special lessons ignore this.</p>
    </>}
    {release === 'days' && <>
      <label>Opens this many days after enrolment<input name="releaseDays" type="number" min={0} max={3650} step={1}
        defaultValue={lesson?.release_after_days ?? ''} /></label>
      <p className="hint">Leave empty or 0 to open it as soon as learners enrol. Special lessons ignore this.</p>
    </>}
    {(release === 'all' || !release) && <p className="hint">To release lessons over time, choose it on the Schedule tab.</p>}
    <label className="inline-check"><input name="published" type="checkbox" defaultChecked={lesson?.published} /> Publish this lesson</label>
    <button className="button">{lesson ? 'Save lesson' : 'Add lesson'}</button>
  </form>
}

export function HandoutForm({ course, lesson }) {
  return <form action={uploadHandout.bind(null, course, lesson.id)} className="subsection">
    <label>{lesson.has_handout ? 'Replace PDF handout' : 'PDF handout'}
      <input name="handout" type="file" accept="application/pdf" required />
    </label>
    <button className="button">Upload PDF</button>
  </form>
}

export function GrantForm({ course, batches }) {
  return <form action={grantAccess.bind(null, course)}>
    <label>Learner email<input name="email" type="email" required maxLength={254} /></label>
    {batches && <label>Batch<select name="batch" required defaultValue="">
      <option value="" disabled>Choose a batch</option>
      {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.name}</option>)}
    </select></label>}
    <label>Reason<textarea name="reason" required maxLength={500} rows={2} /></label>
    <button className="button">Grant access</button>
  </form>
}

export function AttendanceForm({ course, lesson }) {
  return <form action={recordAttendance.bind(null, course, lesson)} className="subsection">
    <label>Attending learner’s email<input name="email" type="email" required maxLength={254} /></label>
    <button className="button">Record attendance</button>
  </form>
}
