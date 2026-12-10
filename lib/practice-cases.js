export const practiceCases = [
  {
    slug: 'incident-triage',
    topic: 'Incident management',
    title: 'Triage an email outage',
    summary: 'One report has become a department-wide outage. Decide what to do with the ticket.',
    situation: 'The service desk has received three reports that outgoing email is stuck. The department lead confirms that nobody on the team can send messages, and customer replies are due this morning.',
    question: 'What should the service desk do first?',
    choices: [
      ['Reset the first caller’s password.', 'A password reset addresses one account. The other reports point to a shared service issue.'],
      ['Record the impact and urgency, then route the incident to the email support team.', 'The affected department and the deadline give support the information it needs to prioritise and investigate the outage.'],
      ['Open a separate fulfilment request for every caller.', 'These callers are reporting the same interruption. Linked reports help the support team see its full impact.'],
    ],
    answer: 1,
  },
  {
    slug: 'laptop-request',
    topic: 'Request fulfilment',
    title: 'Route a laptop request',
    summary: 'A new starter needs a laptop on Monday. Get the request to the right team.',
    situation: 'A manager asks for a standard laptop for a new hire. The hardware team fulfils catalogue requests once the cost centre and delivery details have been approved. Nothing has broken.',
    question: 'Which route gives the hardware team what it needs?',
    choices: [
      ['Submit the laptop catalogue request with the delivery details and cost centre.', 'The request captures the required information and can follow the normal approval and fulfilment steps.'],
      ['Raise a high-priority incident for the hardware team.', 'There is no interruption to an existing service. The hardware team needs an approved request to issue the device.'],
      ['Close the request as soon as the manager approves it.', 'Approval allows fulfilment to begin. The new starter still needs to receive the laptop.'],
    ],
    answer: 0,
  },
  {
    slug: 'change-planning',
    topic: 'Change enablement',
    title: 'Plan a service update',
    summary: 'A planned update overlaps with payroll. Pick a safer window for the change.',
    situation: 'A planned update needs a ten-minute restart. The proposed window now overlaps with payroll processing. The service owner requires an agreed window and a documented rollback plan before work begins.',
    question: 'How should the change owner proceed?',
    choices: [
      ['Use the original window because the restart is short.', 'Even a short interruption could disrupt payroll. The service owner needs to review the new conflict.'],
      ['Mark the update complete and do the work after payroll.', 'Closing the record early would hide the upcoming work and leave the approval and rollback questions open.'],
      ['Agree a new window, document rollback steps and obtain approval for the revised plan.', 'This gives payroll a predictable service window and gives the change team a recovery plan if the update fails.'],
    ],
    answer: 2,
  },
]
