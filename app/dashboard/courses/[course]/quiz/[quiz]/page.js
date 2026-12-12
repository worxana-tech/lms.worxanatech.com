import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CourseEditorHeader } from '../../editor-header'
import { isRecordId, requireCourseStaff } from '../../../../../../lib/course-access'
import { dateTimeInIndia, indiaLocalInput } from '../../../../../../lib/dates'
import { DateField } from '../../../../../date-field'
import { Icon } from '../../../../../icons'
import {
  deleteQuestion, deleteQuiz, grantAttempts, releaseResults, saveQuestion, saveQuizSettings, setFinalQuiz, setQuizPublished,
} from '../actions'
import { WordQuizImport } from '../word-import'
import { KIND_LABELS, QUESTION_KINDS, RESULT_TIMING_LABELS, describeWait, quizChecklist } from '../quiz-rules'

const NOTICES = {
  created: 'Quiz created. Choose its rules and add questions; it stays hidden from learners until you publish it.',
  saved: 'Changes saved.',
  invalid: 'Some values are outside the allowed range. Check the highlighted section and save again.',
  blocked: 'The quiz cannot be published yet. Finish the items in the setup checklist.',
  error: 'The change could not be saved. Try again.',
  published: 'Quiz published. Learners with access can now see it.',
  unpublished: 'Quiz unpublished. Learners cannot start new attempts until you publish it again.',
  locked: 'Unpublish the quiz before changing its questions.',
  removed: 'Question removed.',
  'invalid-image': 'Use a JPG, PNG, WebP or GIF image up to 2 MB.',
  released: 'Results released. Learners who attempted the quiz have been notified.',
  granted: 'Extra attempts granted and the learner has been notified.',
  'confirm-delete': 'Type the quiz title exactly to delete it.',
  'delete-blocked': 'Only quizzes that were never published can be deleted. Unpublish this quiz to hide it instead.',
}

export default async function QuizEditor({ params, searchParams }) {
  const { course, quiz: quizId } = await params
  if (!isRecordId(course) || !isRecordId(quizId)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status, view: rawView, field, question: focusQuestion } = await searchParams
  const view = ['settings', 'questions', 'results'].includes(rawView) ? rawView : 'settings'
  const [record, quizResult, questionResult, lessonResult] = await Promise.all([
    client.from('courses').select('title,status').eq('id', course).maybeSingle(),
    client.from('course_quizzes').select('*').eq('course_id', course).eq('id', quizId).maybeSingle(),
    client.from('quiz_questions').select('*').eq('quiz_id', quizId).order('position').order('id'),
    client.from('lessons').select('id,title,module_title,position').eq('course_id', course).order('position'),
  ])
  if (record.error || quizResult.error || questionResult.error || lessonResult.error) throw new Error('Quiz editor could not load')
  if (!record.data || !quizResult.data) notFound()
  const quiz = quizResult.data
  const questions = questionResult.data
  const checklist = quizChecklist(quiz, questions)
  const done = checklist.filter(item => item.done).length
  const base = `/dashboard/courses/${course}/quiz/${quizId}`
  return <main id="main" className="shell quiz-editor">
    <CourseEditorHeader course={course} title={record.data.title} role={role} active="assessment" status={record.data.status} />
    <p className="crumbs"><Link href={`/dashboard/courses/${course}/quiz`}>All quizzes in this course</Link></p>
    {NOTICES[status] && <p className="notice" role="status">{NOTICES[status]}</p>}
    <section className="panel quiz-overview" aria-labelledby="quiz-title">
      <div className="quiz-overview-main">
        <p className="quiz-overview-kicker">
          <span className="quiz-chip" data-tone={quiz.published ? 'good' : 'muted'}>{quiz.published ? 'Published' : 'Draft'}</span>
          {quiz.is_final && <span className="quiz-chip" data-tone="accent">Final assessment</span>}
          {quiz.kind && <span className="quiz-chip">{KIND_LABELS[quiz.kind]}</span>}
        </p>
        <h2 id="quiz-title">{quiz.title}</h2>
        <SetupRing done={done} total={checklist.length} />
      </div>
      <div className="quiz-overview-actions">
        {quiz.published
          ? <form action={setQuizPublished.bind(null, course, quizId, false)}><button className="button secondary">Unpublish</button></form>
          : <form action={setQuizPublished.bind(null, course, quizId, true)}>
            <button className="button" disabled={done < checklist.length}><Icon name="share" />Publish quiz</button>
          </form>}
      </div>
      {done < checklist.length && <details className="quiz-checklist" open={!quiz.published && status !== 'saved'}>
        <summary>Setup checklist · {checklist.length - done} left</summary>
        <ul>{checklist.map(item => <li key={item.section + item.label} data-done={item.done || undefined}>
          <Icon name={item.done ? 'circleCheck' : 'clock'} /><span>{item.label}</span><small>{item.section}</small>
        </li>)}</ul>
      </details>}
    </section>
    <nav className="quiz-tabs" aria-label="Quiz sections">
      {[['settings', 'Rules'], ['questions', `Questions (${questions.length})`], ['results', 'Attempts and results']].map(([key, label]) =>
        <Link key={key} href={key === 'settings' ? base : `${base}?view=${key}`} aria-current={view === key ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {view === 'settings' && <>
      <SettingsForm course={course} quiz={quiz} lessons={lessonResult.data} field={field} />
      <QuizSideForms course={course} quiz={quiz} />
    </>}
    {view === 'questions' && <QuestionsView client={client} course={course} quiz={quiz} questions={questions} focus={focusQuestion} />}
    {view === 'results' && <ResultsView client={client} course={course} quiz={quiz} />}
  </main>
}

function SetupRing({ done, total }) {
  const share = total ? done / total : 0
  return <div className="setup-ring" role="img" aria-label={`${done} of ${total} setup items done`}>
    <svg viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="15.5" className="setup-ring-track" />
      <circle cx="18" cy="18" r="15.5" className="setup-ring-fill" pathLength="100" strokeDasharray={`${share * 100} 100`} />
    </svg>
    <p><strong>{done} of {total}</strong> setup items done</p>
  </div>
}

const boolValue = value => value === true ? 'yes' : value === false ? 'no' : ''

function Options({ name, value, options, legend, hint, show, invalid }) {
  return <fieldset className="rule" data-show={show} data-invalid={invalid || undefined}>
    <legend>{legend}</legend>
    {hint && <p className="rule-hint">{hint}</p>}
    <div className="rule-options">{options.map(([option, label, detail]) => <label key={option} className="rule-option">
      <input type="radio" name={name} value={option} defaultChecked={value === option} />
      <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
    </label>)}</div>
  </fieldset>
}

const YES_NO = [['yes', 'Yes'], ['no', 'No']]

function SettingsForm({ course, quiz, lessons, field }) {
  const modules = [...new Set(lessons.map(lesson => lesson.module_title).filter(Boolean))]
  const wait = quiz.cooldown_minutes
  const waitUnit = wait === null ? 'hours' : wait % 1440 === 0 && wait > 0 ? 'days' : wait % 60 === 0 ? 'hours' : 'minutes'
  const waitValue = wait === null ? '' : wait / { days: 1440, hours: 60, minutes: 1 }[waitUnit]
  const bad = name => field === name
  return <form action={saveQuizSettings.bind(null, course, quiz.id)} className="quiz-settings">
    {quiz.published && <p className="notice">This quiz is live. Rule changes apply to attempts started after you save; finished attempts keep their results.</p>}
    <section className="panel rule-section" aria-labelledby="rules-basics">
      <h3 id="rules-basics">Basics</h3>
      <label>Quiz title<input name="title" defaultValue={quiz.title} required maxLength={150} /></label>
      <label>Instructions for learners <span className="optional">optional</span>
        <textarea name="instructions" rows={3} maxLength={4000} defaultValue={quiz.instructions} /></label>
      <div className="rule-row">
        <label>Module <span className="optional">optional</span>
          <input name="module_title" list="quiz-modules" defaultValue={quiz.module_title ?? ''} maxLength={150} /></label>
        <label>Show after lesson <span className="optional">optional</span>
          <select name="lesson_id" defaultValue={quiz.lesson_id ?? ''}>
            <option value="">Not linked to a lesson</option>
            {lessons.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
          </select></label>
      </div>
      <datalist id="quiz-modules">{modules.map(name => <option key={name} value={name} />)}</datalist>
      <Options name="kind" value={quiz.kind} legend="Quiz type" invalid={bad('kind')} options={[
        ['graded', 'Graded', 'Pass or fail against a pass mark'],
        ['practice', 'Practice', 'Scored, but no pass or fail'],
        ['survey', 'Survey or feedback', 'No right answers'],
      ]} />
    </section>

    <section className="panel rule-section" aria-labelledby="rules-scoring" data-show="scored">
      <h3 id="rules-scoring">Scoring</h3>
      <Options name="pass_mode" value={quiz.pass_mode} legend="Pass mark type" show="graded" options={[
        ['percent', 'Percentage', 'For example 70%'], ['marks', 'Marks', 'For example 35 marks'],
      ]} />
      <div className="rule-row" data-show="graded">
        <label data-show="percent" data-invalid={bad('pass_percent') || undefined}>Pass mark (%)
          <input name="pass_percent" type="number" min={1} max={100} defaultValue={quiz.pass_percent ?? ''} /></label>
        <label data-show="marks" data-invalid={bad('pass_marks') || undefined}>Pass mark (marks)
          <input name="pass_marks" type="number" min={0.01} max={100000} step="0.01" defaultValue={quiz.pass_marks ?? ''} /></label>
      </div>
      <Options name="negative_marking" value={boolValue(quiz.negative_marking)} legend="Negative marking" show="graded"
        hint="Deduct marks for a wrong answer. Unanswered questions never lose marks." options={YES_NO} />
      <label data-show="graded negative" data-invalid={bad('negative_ratio') || undefined}>Share of the question’s marks deducted
        <input name="negative_ratio" type="number" min={0.01} max={1} step="0.01" defaultValue={quiz.negative_ratio ?? ''} placeholder="For example 0.25" /></label>
      <Options name="partial_marks" value={boolValue(quiz.partial_marks)} legend="Partial marks for multiple-choice questions"
        hint="With partial marks, each right choice earns a share and each wrong choice takes one away (never below zero)." options={YES_NO} />
    </section>

    <section className="panel rule-section" aria-labelledby="rules-attempts">
      <h3 id="rules-attempts">Attempts</h3>
      <div className="rule-row">
        <label data-invalid={bad('attempt_limit') || undefined}>Attempts allowed
          <input name="attempt_limit" type="number" min={1} max={20} defaultValue={quiz.attempt_limit ?? ''} />
          <small className="hint">Staff can unlock extra attempts for one learner from “Attempts and results”.</small></label>
        <div className="rule-wait" data-invalid={bad('cooldown') || undefined}>
          <label>Wait between attempts<input name="cooldown" type="number" min={0} step="any" defaultValue={waitValue} /></label>
          <label><span className="visually-hidden">Wait unit</span><select name="cooldown_unit" defaultValue={waitUnit}>
            <option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option>
          </select></label>
          <small className="hint">Enter 0 for no wait.</small>
        </div>
      </div>
      <Options name="retake_after_pass" value={boolValue(quiz.retake_after_pass)} legend="Can learners retake after passing?" show="graded" options={YES_NO} />
      <Options name="score_policy" value={quiz.score_policy} legend="Score that counts" show="scored" options={[
        ['highest', 'Highest'], ['latest', 'Latest'], ['first', 'First'],
      ]} />
    </section>

    <section className="panel rule-section" aria-labelledby="rules-results">
      <h3 id="rules-results">Results</h3>
      <Options name="result_timing" value={quiz.result_timing} legend="When results appear" invalid={bad('result_timing')} options={[
        ['instant', 'After each question', 'Feedback as soon as an answer is checked'],
        ['submit', 'After submitting', 'When the learner submits the quiz'],
        ['release', 'When staff release them', 'Held until you press Release'],
        ['close', 'After the quiz closes', 'Needs a closing time below'],
      ]} />
      <Options name="instant_retry" value={boolValue(quiz.instant_retry)} legend="Can learners change an answer after seeing feedback?" show="instant"
        hint="The first answer is the one that is scored either way." options={YES_NO} />
      <div data-show="release" data-invalid={bad('results_release_at') || undefined}>
        <DateField label="Release automatically at (IST) — optional" name="results_release_at" type="datetime-local"
          defaultValue={indiaLocalInput(quiz.results_release_at)} />
      </div>
      <div className="rule-grid" data-show="scored">
        <Options name="show_score" value={boolValue(quiz.show_score)} legend="Show the score" options={YES_NO} />
        <Options name="show_pass_fail" value={boolValue(quiz.show_pass_fail)} legend="Show pass or fail" show="graded" options={YES_NO} />
        <Options name="show_question_results" value={boolValue(quiz.show_question_results)} legend="Show which questions were right or wrong" options={YES_NO} />
        <Options name="show_correct_answers" value={boolValue(quiz.show_correct_answers)} legend="Show the correct answers" options={YES_NO} />
        <Options name="show_explanations" value={boolValue(quiz.show_explanations)} legend="Show explanations" options={YES_NO} />
      </div>
      <Options name="answer_reveal" value={quiz.answer_reveal} legend="When are correct answers and explanations revealed?" show="scored reveal" options={[
        ['immediately', 'Right away'], ['after_pass', 'Only after passing'], ['after_attempts', 'Only after all attempts are used'],
      ]} />
    </section>

    <section className="panel rule-section" aria-labelledby="rules-delivery">
      <h3 id="rules-delivery">Taking the quiz</h3>
      <Options name="navigation" value={quiz.navigation} legend="Moving between questions" options={[
        ['free', 'Free', 'Learners can go back and change answers'], ['forward', 'Forward only', 'One question at a time, no going back'],
      ]} />
      <div className="rule-grid">
        <Options name="shuffle_questions" value={boolValue(quiz.shuffle_questions)} legend="Shuffle question order" options={YES_NO} />
        <Options name="shuffle_choices" value={boolValue(quiz.shuffle_choices)} legend="Shuffle answer choices" options={YES_NO} />
      </div>
      <Options name="question_selection" value={quiz.question_selection} legend="Questions in each attempt" options={[
        ['all', 'All active questions'], ['random', 'A random set from the question bank'],
      ]} />
      <label data-show="random" data-invalid={bad('draw_count') || undefined}>Number of random questions
        <input name="draw_count" type="number" min={1} max={100} defaultValue={quiz.draw_count ?? ''} /></label>
      <Options name="timed" value={boolValue(quiz.timed)} legend="Time limit for the whole quiz" options={YES_NO} />
      <label data-show="timed" data-invalid={bad('time_limit_minutes') || undefined}>Minutes allowed
        <input name="time_limit_minutes" type="number" min={1} max={240} defaultValue={quiz.time_limit_minutes ?? ''} /></label>
      <Options name="tab_warning" value={boolValue(quiz.tab_warning)} legend="Warn when the learner leaves the tab"
        hint="Learners see a warning and staff see how many times they left." options={YES_NO} />
    </section>

    <section className="panel rule-section" aria-labelledby="rules-availability">
      <h3 id="rules-availability">Availability</h3>
      <Options name="availability" value={quiz.availability} legend="When the quiz is open" options={[
        ['always', 'As soon as it is published'], ['window', 'Between set dates and times'],
      ]} />
      <div className="rule-row" data-show="window" data-invalid={bad('closes_at') || bad('opens_at') || undefined}>
        <DateField label="Opens at (IST)" name="opens_at" type="datetime-local" defaultValue={indiaLocalInput(quiz.opens_at)} />
        <DateField label="Closes at (IST)" name="closes_at" type="datetime-local" defaultValue={indiaLocalInput(quiz.closes_at)} />
      </div>
      <Options name="prerequisite" value={quiz.prerequisite} legend="What learners must finish first" options={[
        ['none', 'Nothing'], ['lessons', 'A share of the lessons'], ['module', 'A chosen module'],
      ]} />
      <label data-show="lessons" data-invalid={bad('prerequisite_percent') || undefined}>Lessons completed first (%)
        <input name="prerequisite_percent" type="number" min={1} max={100} defaultValue={quiz.prerequisite_percent ?? ''} /></label>
      <label data-show="module">Module to finish first
        <select name="prerequisite_module" defaultValue={quiz.prerequisite_module ?? ''}>
          <option value="">Choose a module</option>
          {modules.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
      <Options name="show_rules" value={boolValue(quiz.show_rules)} legend="Show these rules to learners before they start" options={YES_NO} />
    </section>
    <div className="quiz-save-bar"><button className="button">Save rules</button></div>
    <section className="panel rule-section quiz-danger" aria-labelledby="rules-more">
      <h3 id="rules-more">More</h3>
      <FinalToggle quiz={quiz} />
      {!quiz.first_published_at && <DeleteQuiz quiz={quiz} />}
    </section>
  </form>
}

// Separate forms placed after the main form so the browser never nests them.
function FinalToggle({ quiz }) {
  return <p className="hint">{quiz.is_final ? 'This is the final assessment the certificate uses.' : 'This quiz is not the final assessment.'}{' '}
    <button className="text-button" form={`final-${quiz.id}`}>{quiz.is_final ? 'Stop using it as the final assessment' : 'Make it the final assessment'}</button>
  </p>
}

function DeleteQuiz({ quiz }) {
  return <details className="quiz-delete">
    <summary>Delete this quiz</summary>
    <p className="hint">Only quizzes that were never published can be deleted. Type <strong>{quiz.title}</strong> to confirm.</p>
    <label>Quiz title<input name="confirm" form={`delete-${quiz.id}`} autoComplete="off" /></label>
    <button className="button danger" form={`delete-${quiz.id}`}><Icon name="trash" />Delete quiz</button>
  </details>
}

function QuizSideForms({ course, quiz }) {
  return <>
    <form id={`final-${quiz.id}`} action={setFinalQuiz.bind(null, course, quiz.id)} hidden>
      {!quiz.is_final && <input type="hidden" name="final" value="on" />}
    </form>
    <form id={`delete-${quiz.id}`} action={deleteQuiz.bind(null, course, quiz.id)} hidden />
  </>
}

async function QuestionsView({ client, course, quiz, questions, focus }) {
  const paths = questions.map(question => question.image_path).filter(Boolean)
  const signed = paths.length ? (await client.storage.from('quiz-media').createSignedUrls(paths, 600)).data ?? [] : []
  const images = new Map(signed.filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]))
  const next = Math.min((questions.at(-1)?.position ?? 0) + 1, 100)
  const totalMarks = questions.filter(question => question.active).reduce((sum, question) => sum + Number(question.marks), 0)
  return <>
    {quiz.published && <p className="notice">Unpublish the quiz to add, change or remove questions.</p>}
    <section className="panel editor-panel" aria-labelledby="questions-title">
      <div className="quiz-list-head">
        <h2 id="questions-title">Questions</h2>
        <p className="hint">{questions.filter(question => question.active).length} active · {totalMarks} marks in total</p>
      </div>
      {questions.length === 0 && <p className="hint">No questions yet. Add one below or import a Word file.</p>}
      <ol className="question-admin-list">{questions.map(question => <li key={question.id}>
        <details open={focus === question.id}>
          <summary>
            <span className="question-admin-number">{question.position}</span>
            <span className="question-admin-prompt">{question.prompt}</span>
            <span className="question-admin-meta">
              <span className="quiz-chip">{QUESTION_KINDS[question.kind]}</span>
              <span>{Number(question.marks)} {Number(question.marks) === 1 ? 'mark' : 'marks'}</span>
              {question.image_path && <Icon name="image" />}
              {!question.active && <span className="quiz-chip" data-tone="muted">Hidden</span>}
            </span>
          </summary>
          {quiz.published ? <QuestionSummary question={question} image={images.get(question.image_path)} />
            : <QuestionForm course={course} quiz={quiz} question={question} image={images.get(question.image_path)} />}
        </details>
      </li>)}</ol>
      {!quiz.published && <details className="question-add" open={questions.length === 0}>
        <summary><Icon name="plus" />Add a question</summary>
        <QuestionForm course={course} quiz={quiz} position={next} />
      </details>}
    </section>
    {!quiz.published && <WordQuizImport course={course} quiz={quiz.id} published={quiz.published} />}
  </>
}

function QuestionSummary({ question, image }) {
  return <div className="question-summary">
    {image && <img src={image} alt="" className="question-image" />}
    {question.choices.length > 0 && <ol type="A">{question.choices.map((choice, index) => <li key={index}>
      {question.correct_choices.includes(index + 1) ? <strong>{choice} (correct)</strong> : choice}</li>)}</ol>}
    {question.kind === 'number' && <p>Answer: {question.number_answer ?? 'not set'}{Number(question.number_tolerance) > 0 && ` ± ${question.number_tolerance}`}</p>}
    {question.model_answer && <p>Model answer: {question.model_answer}</p>}
    {question.explanation && <p className="hint">Explanation: {question.explanation}</p>}
  </div>
}

function QuestionForm({ course, quiz, question, position, image }) {
  const action = saveQuestion.bind(null, course, quiz.id, question?.id ?? null)
  const kind = question?.kind ?? 'single'
  return <form action={action} className="question-form">
    <div className="rule-row">
      <label>Question type<select name="kind" defaultValue={kind}>
        {Object.entries(QUESTION_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Marks<input name="marks" type="number" min={0.25} max={1000} step="0.25" defaultValue={question ? Number(question.marks) : ''} required /></label>
      <label>Order<input name="position" type="number" min={1} max={100} defaultValue={question?.position ?? position} required /></label>
    </div>
    <label>Question<textarea name="prompt" rows={3} defaultValue={question?.prompt} maxLength={1000} required /></label>
    <div className="question-image-field">
      {image && <img src={image} alt="" className="question-image" />}
      <label>{image ? 'Replace the image' : 'Image'} <span className="optional">optional · JPG, PNG, WebP or GIF up to 2 MB</span>
        <input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif" /></label>
      {image && <label className="inline-check"><input name="remove_image" type="checkbox" /> Remove the image</label>}
    </div>
    <fieldset className="question-choices" data-kind="choice">
      <legend>Answer choices</legend>
      <p className="rule-hint">Tick the correct answer. For multiple choice, tick every correct answer.</p>
      {[1, 2, 3, 4, 5].map(number => <div key={number} className="question-choice">
        <label className="inline-check"><input name="correct" type="checkbox" value={number}
          defaultChecked={question?.kind !== 'true_false' && question?.correct_choices.includes(number)} />
          <span className="visually-hidden">Choice {number} is correct</span></label>
        <label><span className="visually-hidden">Choice {number}</span>
          <input name={`choice-${number}`} defaultValue={question?.kind === 'true_false' ? '' : question?.choices[number - 1]} maxLength={300}
            placeholder={number < 3 ? `Choice ${number}` : `Choice ${number} (optional)`} /></label>
      </div>)}
    </fieldset>
    <fieldset className="question-truth" data-kind="true_false">
      <legend>Correct answer</legend>
      <div className="rule-options">
        {[['true', 'True', 1], ['false', 'False', 2]].map(([value, label, index]) => <label key={value} className="rule-option">
          <input type="radio" name="truth" value={value} defaultChecked={question?.kind === 'true_false' && question.correct_choices.includes(index)} />
          <span><strong>{label}</strong></span>
        </label>)}
      </div>
    </fieldset>
    <div className="rule-row" data-kind="number">
      <label>Correct number<input name="number_answer" type="number" step="any" defaultValue={question?.number_answer ?? ''} /></label>
      <label>Accepted margin (±)<input name="number_tolerance" type="number" min={0} step="any" defaultValue={question?.number_tolerance ?? 0} /></label>
    </div>
    <label data-kind="short_text">Model answer for the marker <span className="optional">optional, never shown to learners</span>
      <textarea name="model_answer" rows={2} maxLength={2000} defaultValue={question?.model_answer} /></label>
    <label>Explanation <span className="optional">optional, shown when the rules allow</span>
      <textarea name="explanation" rows={2} maxLength={2000} defaultValue={question?.explanation} /></label>
    <label className="inline-check"><input name="active" type="checkbox" defaultChecked={question?.active ?? true} /> Use this question in the quiz</label>
    <div className="question-form-actions">
      <button className="button">{question ? 'Save question' : 'Add question'}</button>
      {question && <button className="button secondary danger" formAction={deleteQuestion.bind(null, course, quiz.id, question.id)} formNoValidate>
        <Icon name="trash" />Remove</button>}
    </div>
  </form>
}

async function ResultsView({ client, course, quiz }) {
  const [attemptResult, enrolled] = await Promise.all([
    client.rpc('staff_quiz_attempts', { quiz: quiz.id }),
    client.from('course_enrolments').select('learner_id').eq('course_id', quiz.course_id).is('revoked_at', null).limit(500),
  ])
  const attempts = attemptResult.data ?? []
  const ids = [...new Set([...(enrolled.data ?? []).map(row => row.learner_id), ...attempts.map(attempt => attempt.learner_id)])]
  const people = ids.length ? (await client.rpc('staff_people', { ids })).data ?? [] : []
  const held = quiz.result_timing === 'release'
  const released = held && quiz.results_release_at && Date.parse(quiz.results_release_at) <= Date.now()
  return <>
    {held && <section className="panel editor-panel quiz-release" aria-labelledby="release-title">
      <h2 id="release-title">Results release</h2>
      {released ? <p>Released on {dateTimeInIndia(quiz.results_release_at)} IST. Learners can see their results.</p>
        : <>
          <p>Results are held. {quiz.results_release_at ? `They release automatically on ${dateTimeInIndia(quiz.results_release_at)} IST, or now:` : 'Learners see them after you release them.'}</p>
          <form action={releaseResults.bind(null, course, quiz.id)}><button className="button">Release results now</button></form>
        </>}
    </section>}
    {quiz.kind === 'survey' ? <SurveySummary attempts={attempts} /> : null}
    <section className="panel editor-panel" aria-labelledby="attempts-title">
      <div className="quiz-list-head">
        <h2 id="attempts-title">Attempts</h2>
        <p className="hint">{attempts.length} submitted · {quiz.attempt_limit ?? '—'} attempts allowed · {quiz.cooldown_minutes
          ? `${describeWait(quiz.cooldown_minutes)} between attempts` : 'no wait between attempts'} · results {quiz.result_timing
          ? RESULT_TIMING_LABELS[quiz.result_timing].toLowerCase() : 'not chosen'}</p>
      </div>
      {attempts.length === 0 ? <p className="hint">No attempts yet.</p>
        : <div className="table-scroll"><table className="quiz-attempts-table">
          <thead><tr><th scope="col">Learner</th><th scope="col">Submitted (IST)</th><th scope="col">Score</th><th scope="col">Result</th><th scope="col">Left the tab</th></tr></thead>
          <tbody>{attempts.map(attempt => <tr key={attempt.id}>
            <th scope="row">{attempt.learner_name}<small>{attempt.email}</small></th>
            <td>{dateTimeInIndia(attempt.submitted_at)}</td>
            <td>{quiz.kind === 'survey' ? '—' : `${Number(attempt.score ?? 0)} / ${Number(attempt.max_score ?? 0)} (${Number(attempt.percent ?? 0)}%)`}</td>
            <td><AttemptResult attempt={attempt} kind={quiz.kind} /></td>
            <td>{attempt.focus_losses ? `${attempt.focus_losses}×` : '—'}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>
    <section className="panel editor-panel" aria-labelledby="grant-title">
      <h2 id="grant-title">Unlock extra attempts</h2>
      <p className="hint">Adds attempts for one learner on top of the quiz limit. The learner is notified.</p>
      {people.length === 0 ? <p className="hint">No learners have access to this course yet.</p>
        : <form action={grantAttempts.bind(null, course, quiz.id)} className="rule-row quiz-grant">
          <label>Learner<select name="learner" required defaultValue="">
            <option value="" disabled>Choose a learner</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.full_name || person.email} · {person.email}</option>)}
          </select></label>
          <label>Extra attempts<input name="extra" type="number" min={1} max={20} defaultValue={1} required /></label>
          <button className="button">Unlock</button>
        </form>}
    </section>
  </>
}

function AttemptResult({ attempt, kind }) {
  if (attempt.status === 'pending_review') return <Link className="quiz-chip" data-tone="warn" href="/dashboard/marking">Waiting for marking</Link>
  if (kind === 'survey') return <span className="quiz-chip">Response</span>
  if (kind === 'practice') return <span className="quiz-chip">Practice</span>
  return <span className="quiz-chip" data-tone={attempt.passed ? 'good' : 'bad'}>{attempt.passed ? 'Passed' : 'Not passed'}</span>
}

function SurveySummary({ attempts }) {
  const questions = new Map()
  for (const attempt of attempts) {
    for (const [id, item] of Object.entries(attempt.results ?? {})) {
      const entry = questions.get(id) ?? { prompt: item.prompt, index: item.index, kind: item.kind, choices: item.choices ?? [], counts: [], texts: [] }
      if (Array.isArray(item.answer)) for (const value of item.answer) entry.counts[value - 1] = (entry.counts[value - 1] ?? 0) + 1
      else if (typeof item.answer === 'string' && item.answer) entry.texts.push(item.answer)
      questions.set(id, entry)
    }
  }
  const list = [...questions.values()].sort((a, b) => a.index - b.index)
  if (!list.length) return null
  return <section className="panel editor-panel" aria-labelledby="survey-title">
    <h2 id="survey-title">Survey responses</h2>
    <ol className="survey-summary">{list.map(entry => {
      const total = entry.counts.reduce((sum, value) => sum + (value ?? 0), 0)
      return <li key={entry.prompt + entry.index}>
        <p><strong>{entry.prompt}</strong></p>
        {entry.choices.length > 0 && <ul>{entry.choices.map((choice, index) => {
          const count = entry.counts[index] ?? 0
          return <li key={index} className="survey-bar">
            <span>{choice}</span><span className="survey-bar-track"><span style={{ inlineSize: `${total ? count / total * 100 : 0}%` }} /></span>
            <span>{count}</span>
          </li>
        })}</ul>}
        {entry.texts.length > 0 && <ul className="survey-texts">{entry.texts.slice(0, 50).map((value, index) => <li key={index}>{value}</li>)}</ul>}
      </li>
    })}</ol>
  </section>
}
