import 'server-only'
import { isProductionDeployment } from './transport'

export function demoModeEnabled() {
  return process.env.WORXANA_DEMO_MODE === '1' && !isProductionDeployment()
}

export const learningPaths = [
  { id: 'administrator', title: 'Platform administrator', tag: 'AD', theme: 'mint',
    description: 'Configure the platform and build confidence with day-to-day admin work.' },
  { id: 'developer', title: 'Application developer', tag: 'DV', theme: 'blue',
    description: 'Build scoped apps, automate workflows and connect systems.' },
  { id: 'service-delivery', title: 'Service delivery specialist', tag: 'SD', theme: 'sand',
    description: 'Design service experiences that work for teams and end users.' },
]

const entries = [
  {
    id: 'platform-essentials', title: 'ServiceNow Platform Essentials', path: 'administrator', theme: 'mint',
    level: 'Beginner', duration: '2 hours',
    summary: 'Find your way around an instance, work with records, and understand who can see and change data.',
    outcomes: ['Navigate lists, forms, and queues', 'Use filters to find the records you need', 'Tell the difference between groups and roles'],
    lessons: [
      ['Navigate the platform', 'Start with the application navigator to find what you need. Open a list to compare records, then open a record to see the form. The list and form show the same data at different levels of detail.', 'navigation'],
      ['Find and filter records', 'Build a filter using a field, an operator, and a value. Start with a single condition, verify the result, and add conditions as needed.'],
      ['Work with groups and roles', 'Use groups to organise people who work together. A role gives a user access to a set of capabilities. Assign roles through groups when it fits your access model.'],
    ],
    question: 'Which view lets you see individual fields on one record?', choices: ['List', 'Form', 'Application navigator'], answer: 1,
    explanation: 'A form shows fields for one record. A list helps you scan and compare records.',
  },
  {
    id: 'itsm-fundamentals', title: 'IT Service Management Fundamentals', path: 'service-delivery', theme: 'blue',
    level: 'Beginner', duration: '3 hours',
    summary: 'Follow an incident from report to resolution and learn where requests, problems, and changes fit.',
    outcomes: ['Classify common work items', 'Prioritise incidents using impact and urgency', 'Create a clear handoff between teams'],
    lessons: [
      ['Choose the right record type', 'An incident represents an interruption or reduced service quality. A request asks for something defined, such as equipment or access. Problems and changes have their own records and purposes.', 'incident'],
      ['Triage an incident', 'Identify who is affected and how quickly normal service needs to resume. Record the impact and urgency, then assign the incident to the team best placed to investigate.'],
      ['Resolve and communicate', 'Record the resolution in plain language, share relevant updates, and check whether another team needs to follow up.'],
    ],
    question: 'Which record would you use for an unexpected email outage?', choices: ['Service request', 'Incident', 'Catalogue item'], answer: 1,
    explanation: 'An incident records an unplanned interruption and the work needed to restore service.',
  },
  {
    id: 'workflow-automation', title: 'Workflow Automation with Flow Designer', path: 'developer', theme: 'sand',
    level: 'Intermediate', duration: '4 hours',
    summary: 'Build a reusable approval flow and test how it handles the happy path, rejection, and errors.',
    outcomes: ['Select a trigger and pass its data to an action', 'Add an approval with clear outcomes', 'Test and inspect an execution'],
    lessons: [
      ['Design a flow', 'Write down what starts the flow and what successful completion looks like. A trigger begins the flow. Each action should contribute a clear step toward the result.'],
      ['Build an approval', 'Identify who needs to make the decision. Define paths for approval and rejection. Include the context the approver needs to make the decision.'],
      ['Test an execution', 'Use representative test data. Compare the expected and actual results for approval, rejection, and missing information.'],
    ],
    question: 'What determines when a flow begins?', choices: ['A trigger', 'A dashboard', 'A report'], answer: 0,
    explanation: 'A trigger determines when the flow runs and often provides its starting data.',
  },
  {
    id: 'configuration-data', title: 'CMDB and Configuration Data', path: 'administrator', theme: 'blue',
    level: 'Intermediate', duration: '3 hours',
    summary: 'Map configuration items and their relationships so service teams can understand change and impact.',
    outcomes: ['Identify suitable configuration items', 'Describe relationships between items', 'Check configuration data for consistency'],
    lessons: [
      ['Model configuration items', 'Start with the items you manage and the services they support. A configuration item might represent an application, server, or another component relevant to service delivery.'],
      ['Document relationships', 'Describe how components depend on each other. Establish a consistent direction and naming convention so people can interpret the relationship.'],
      ['Review data quality', 'Look for duplicate records, missing required values, and outdated ownership. Assign responsibility for correcting each issue.'],
    ],
    question: 'What helps show which service a server change might affect?', choices: ['Relationships between items', 'User preferences', 'A list layout'], answer: 0,
    explanation: 'Relationships connect infrastructure and applications to the services they support.',
  },
  {
    id: 'scoped-apps', title: 'Build Your First Scoped Application', path: 'developer', theme: 'mint',
    level: 'Intermediate', duration: '5 hours',
    summary: 'Put together a small application with a data model, a form, and access rules.',
    outcomes: ['Plan an application data model', 'Create useful forms and lists', 'Verify access with different user roles'],
    lessons: [
      ['Define the application scope', 'A scoped application groups the records and configuration that belong to one solution. Decide which parts need to interact with other applications.'],
      ['Build your first form', 'Make the most frequently used fields easy to find. Check that required fields make sense for the people creating and updating records.'],
      ['Verify permissions', 'Test an administrator and an ordinary user. Try reading and updating records from the normal user workflow using each role.'],
    ],
    question: 'Who should you test with before making an app available?', choices: ['Only the application creator', 'People with representative roles', 'Only users with full access'], answer: 1,
    explanation: 'Representative roles show whether each user can do the work they need to do.',
  },
  {
    id: 'service-catalogue', title: 'Design a Better Service Catalogue', path: 'service-delivery', theme: 'sand',
    level: 'Beginner', duration: '2 hours',
    summary: 'Turn a common request into a clear catalogue item with the right questions and fulfilment steps.',
    outcomes: ['Write a catalogue entry users can recognise', 'Collect the right request details', 'Map the fulfilment process'],
    lessons: [
      ['Write for the requester', 'Use the words people already use to describe their request. State who the item is for and what happens after someone submits it.'],
      ['Choose useful questions', 'Collect the details fulfilment teams need. Keep questions short and use clear defaults when possible.'],
      ['Walk through fulfilment', 'Test the request from submission to delivery. Check that ownership, approvals, and updates are clear at each step.'],
    ],
    question: 'Which question belongs in a request form?', choices: ['Any question the form can hold', 'A question needed to fulfil the request', 'Only a question for the administrator'], answer: 1,
    explanation: 'Every question should help the fulfilment team deliver the request or clarify the decision.',
  },
]

export function getDemoCourses() {
  return demoModeEnabled() ? entries : []
}
