import { CourseEditorHeader } from '../editor-header'
import { notFound } from 'next/navigation'
import { isRecordId, requireCourseStaff } from '../../../../../lib/course-access'
import { saveQuestion, saveQuiz } from './actions'
import { WordQuizImport } from './word-import'

export default async function QuizEditor({ params, searchParams }) {
  const { course } = await params
  if (!isRecordId(course)) notFound()
  const { client, role } = await requireCourseStaff()
  const { status } = await searchParams
  const [record, quiz, questions] = await Promise.all([
    client.from('courses').select('title,status').eq('id', course).maybeSingle(),
    client.from('course_quizzes').select('*').eq('course_id', course).maybeSingle(),
    client.from('quiz_questions').select('*').eq('course_id', course).order('position').order('id'),
  ])
  if (record.error || quiz.error || questions.error) throw new Error('Quiz editor could not load')
  if (!record.data) notFound()
  const settings = quiz.data
  return <main id="main" className="shell">
    <CourseEditorHeader course={course} title={record.data.title} role={role} active="assessment" status={record.data.status} />
    {status === 'saved' && <p className="notice" role="status">Changes saved.</p>}
    {status === 'empty' && <p className="notice" role="status">Add an active question before publishing the quiz.</p>}
    {(status === 'invalid' || status === 'error') && <p className="notice" role="status">Check the settings, choices and correct answers and try again.</p>}
    <section className="panel editor-panel">
      <h2>Quiz settings</h2>
      <form action={saveQuiz.bind(null, course)}>
        <label>Title<input name="title" defaultValue={settings?.title ?? 'Course assessment'} required maxLength={150} /></label>
        <label>Pass mark (%)<input name="pass" type="number" min="1" max="100" defaultValue={settings?.pass_percent ?? 70} required /></label>
        <label>Attempts allowed<input name="limit" type="number" min="1" max="20" defaultValue={settings?.attempt_limit ?? 3} required /></label>
        <label>Time limit in minutes<input name="duration" type="number" min={1} max={240} defaultValue={settings?.time_limit_minutes ?? ''} /></label>
        <p className="hint">Leave the time limit blank for an untimed quiz.</p>
        <label className="inline-check"><input name="published" type="checkbox" defaultChecked={settings?.published} /> Publish quiz</label>
        <button className="button">Save quiz</button>
      </form>
    </section>
    {settings && <WordQuizImport course={course} published={settings.published} />}
    {settings && <section className="panel editor-panel">
      <h2>Questions</h2>
      {questions.data.map(question => <details key={question.id}>
        <summary>{question.position}. {question.prompt}</summary>
          {settings.published ? <p>Unpublish the quiz to edit this question.</p>
            : <QuestionForm course={course} question={question} position={question.position} />}
      </details>)}
      {!settings.published && <details><summary>Add a question</summary>
        <QuestionForm course={course} position={Math.min((questions.data.at(-1)?.position ?? 0) + 1, 100)} />
      </details>}
    </section>}
  </main>
}

function QuestionForm({ course, question, position }) {
  return <form action={saveQuestion.bind(null, course, question?.id ?? null)}>
    <label>Question<textarea name="prompt" rows={3} defaultValue={question?.prompt} maxLength={1000} required /></label>
    <label>Order<input name="position" type="number" min="1" max="100" defaultValue={position} required /></label>
    {[1, 2, 3, 4, 5].map(number => <fieldset key={number}>
      <legend>Choice {number}</legend>
      <label>Answer text<input name={`choice-${number}`} defaultValue={question?.choices[number - 1]} maxLength={300} required={number < 3} /></label>
      <label className="inline-check"><input name="correct" type="checkbox" value={number}
        defaultChecked={question?.correct_choices.includes(number)} /> Correct answer</label>
    </fieldset>)}
    <label className="inline-check"><input name="active" type="checkbox" defaultChecked={question?.active ?? true} /> Show in quiz</label>
    <button className="button">Save question</button>
  </form>
}
