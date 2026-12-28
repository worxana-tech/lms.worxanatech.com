import { pendingSteps, setupValues, stepTopic, courseTopics } from '../setup-fields'
import { courseEditorUrl } from '../editor-links'

// What is left before a course can be published, and whether its setup is still open.
export function setupState(record, checklist, role) {
  const values = setupValues(record, 'course')
  const batchCount = checklist?.items.find(item => item.area === 'Batches')?.done === false ? 0 : 1
  const meta = { kind: 'course', finance: role === 'super_admin', batchCount }
  const pending = pendingSteps(values, meta)
  const open = record.status === 'draft' || record.status === 'unpublished'
  return { values, meta, pending, unfinished: open && pending.length > 0, ready: open && !pending.length }
}

export function stepUrl(course, step, role) {
  if (step === 'price') return role === 'super_admin' ? courseEditorUrl(course, { view: 'price' }) : null
  return courseEditorUrl(course, { view: 'settings', topic: stepTopic(step) })
}

// The places to go for the unfinished steps, each named once.
export function missingPlaces(course, pending, role, state) {
  const titles = Object.fromEntries(courseTopics(state.values, state.meta).map(topic => [topic.id, topic.title]))
  const places = new Map()
  for (const { id } of pending) {
    const title = id === 'price' ? role === 'super_admin' ? 'Price' : 'Price (Super Admin)' : titles[stepTopic(id)]
    places.set(title, stepUrl(course, id, role))
  }
  return [...places]
}
