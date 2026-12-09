import { grantAccess, recordAttendance, saveCourse, saveLesson, uploadHandout } from './actions'
import { indiaLocalInput } from '../../../lib/dates'

export const messages = {
  saved: 'Changes saved.',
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
  error: 'The change could not be saved. Please try again.',
}

export function StudioNotice({ status }) {
  if (typeof status !== 'string' || !Object.hasOwn(messages, status)) return null
  return <p className="notice" role="status">{messages[status]}</p>
}

export function CourseForm({ course }) {
  return <form action={saveCourse.bind(null, course?.id ?? null)}>
    <label>Course title<input name="title" required maxLength={150} defaultValue={course?.title} /></label>
    <label>Summary<textarea name="summary" rows={4} maxLength={2000} defaultValue={course?.summary} /></label>
    <label>Full description<textarea name="description" rows={5} maxLength={12000} defaultValue={course?.description} /></label>
    <div className="workspace-columns">
      <label>Category<input name="category" maxLength={100} defaultValue={course?.category} /></label>
      <label>Level<select name="level" defaultValue={course?.level ?? ''}>
        <option value="">Unspecified</option><option value="beginner">Beginner</option>
        <option value="intermediate">Intermediate</option><option value="advanced">Advanced</option>
      </select></label>
      <label>Duration in minutes<input name="duration" type="number" min={1} max={10000} defaultValue={course?.duration_minutes ?? ''} /></label>
      <label>Instructor<input name="instructor" maxLength={150} defaultValue={course?.instructor} /></label>
    </div>
    <label>Prerequisites<textarea name="prerequisites" rows={3} maxLength={4000} defaultValue={course?.prerequisites} /></label>
    <label>Learning outcomes<textarea name="outcomes" rows={3} maxLength={4000} defaultValue={course?.outcomes} /></label>
    <label>Thumbnail HTTPS URL<input name="thumbnail" type="url" maxLength={1000} defaultValue={course?.thumbnail_url ?? ''} /></label>
    <label>Price in INR<input name="price" type="number" min="1" max="1000000" step="0.01"
      defaultValue={course?.price_paise == null ? '' : course.price_paise / 100} /></label>
    <label className="inline-check"><input name="free" type="checkbox" defaultChecked={course?.free_enrolment} /> Allow free enrolment</label>
    <p className="hint">Leave the price blank when free enrolment is enabled.</p>
    <label>Default access period in days<input name="accessDays" type="number" min={1} max={3650}
      defaultValue={course?.default_access_days ?? ''} /></label>
    <p className="hint">Applies to new enrolments. Leave blank for access without an expiry date.</p>
    <label>Status<select name="status" defaultValue={course?.status ?? 'draft'}>
      <option value="draft">Draft</option>
      <option value="published">Published</option>
      <option value="unpublished">Unpublished</option>
      <option value="archived">Archived</option>
    </select></label>
    <fieldset>
      <legend>Certificate requirements</legend>
      <label>Published lessons completed (%)<input name="certificateLessons" type="number" min={0} max={100}
        required defaultValue={course?.certificate_lessons ?? 100} /></label>
      <label>Quiz pass<select name="certificateQuiz" defaultValue={course?.certificate_quiz ?? 'if_configured'}>
        <option value="if_configured">Required once a quiz has been published</option>
        <option value="required">Always required</option><option value="none">Optional</option>
      </select></label>
      <label>Published Meet sessions attended (%)<input name="certificateAttendance" type="number" min={0} max={100}
        required defaultValue={course?.certificate_attendance ?? 0} /></label>
    </fieldset>
    <button className="button">{course ? 'Save course' : 'Create course'}</button>
  </form>
}

export function LessonForm({ course, lesson, position }) {
  return <form action={saveLesson.bind(null, course, lesson?.id ?? null)}>
    <label>Lesson title<input name="title" required maxLength={150} defaultValue={lesson?.title} /></label>
    <label>Module<input name="module" maxLength={150} defaultValue={lesson?.module_title} /></label>
    <label>Order<input name="position" type="number" min={1} max={9999} required defaultValue={lesson?.position ?? position} /></label>
    <label>Lesson text<textarea name="body" rows={5} maxLength={20000} defaultValue={lesson?.body} /></label>
    <p className="hint">Use Markdown for headings, lists, links, images and code blocks.</p>
    <label>Google Drive video<input name="drive" type="url" defaultValue={lesson?.drive_url ?? ''} /></label>
    <label className="inline-check"><input name="driveRestricted" type="checkbox" />
      Drive access is set to Restricted and shared with eligible learners</label>
    <p className="hint">{lesson?.drive_restricted ? 'The current link is confirmed. Confirm again after replacing it.' : 'Required to show a recording on a paid course.'}</p>
    <label>Google Meet session<input name="meet" type="url" defaultValue={lesson?.meet_url ?? ''} /></label>
    <label>Session starts (IST)<input name="session" type="datetime-local" defaultValue={indiaLocalInput(lesson?.session_starts_at)} /></label>
    <label>Session ends (IST)<input name="sessionEnd" type="datetime-local" defaultValue={indiaLocalInput(lesson?.session_ends_at)} /></label>
    <p className="hint">Sessions without an end time stay visible for one hour after they start.</p>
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

export function GrantForm({ course }) {
  return <form action={grantAccess.bind(null, course)}>
    <label>Learner email<input name="email" type="email" required maxLength={254} /></label>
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
