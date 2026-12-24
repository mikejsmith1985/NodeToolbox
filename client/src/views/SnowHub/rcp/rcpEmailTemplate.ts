// rcpEmailTemplate.ts — The approval email's built-in wording, and how its {{placeholders}} are filled in.
//
// Change Management publishes one template for this email (GH #441) and may change it, so the wording is a setting: plain
// text with {{placeholders}} where the app puts the change's facts. [WRITE: …] marks what Copilot writes and
// [CONFIRM: …] what the app does not hold — a placeholder with no value, or one the app does not know, becomes that.

/** The line that becomes the extra questions when the change is not on one of the allowed nights. */
export const OTHER_NIGHT_QUESTIONS_PLACEHOLDER = 'other night questions';

/** Every placeholder the email can use, with what the app puts there (shown beside the editor and sent to Copilot). */
export const RCP_EMAIL_PLACEHOLDERS: ReadonlyArray<{ name: string; meaning: string }> = [
  { name: 'director or manager', meaning: 'the CI owner\'s director or manager, who the email is addressed to' },
  { name: 'and process owner', meaning: '" and <name>" when a Change Process Owner is set, otherwise nothing' },
  { name: 'change number', meaning: 'the change\'s number' },
  { name: 'title', meaning: 'the change\'s title' },
  { name: 'configuration item', meaning: 'the system being changed' },
  { name: 'CI owner', meaning: 'the owner of that system' },
  { name: 'window', meaning: 'the planned start and end, Central Time' },
  { name: 'risk', meaning: 'the risk level' },
  { name: 'last day', meaning: 'the last day of the restricted period, such as January 19, 2027' },
  { name: 'period end', meaning: 'the last day with its end time' },
  { name: OTHER_NIGHT_QUESTIONS_PLACEHOLDER, meaning: 'on a line of its own: the extra questions, only when the work is not on an allowed night' },
  { name: 'sender name', meaning: 'your name' },
  { name: 'sender contact', meaning: 'your team or contact details' },
];

/** Placeholders the email cannot do without: who it goes to, and which change it is about. */
export const REQUIRED_EMAIL_PLACEHOLDERS = ['director or manager', 'change number'] as const;

/** The two questions Change Management adds for a window outside the allowed nights. */
export const BUILT_IN_OTHER_NIGHT_QUESTIONS = [
  'Why must this occur during Monday - Friday?',
  '[WRITE: why this cannot run on a Friday, Saturday or Sunday night]',
  '',
  'What is the impact of deploying on a weekend?',
  '[WRITE: the impact of moving this to a weekend night]',
].join('\n');

/** Change Management's approval request email (GH #441). */
export const BUILT_IN_EMAIL_TEMPLATE = [
  'Subject: RCP approval request — {{change number}}',
  '',
  'Hello {{director or manager}}{{and process owner}},',
  '',
  'Please review the attached PDF of change {{change number}} and reply with your approval before I submit it for Change Management review.',
  '',
  'You are the director-level approver identified through the affected configuration item (CI) owner’s leadership chain.',
  '',
  'Change summary',
  'Change number and title: {{change number}} — {{title}}',
  'Affected service and CI(s): {{configuration item}}',
  'CI owner: {{CI owner}}',
  'Proposed implementation window: {{window}}',
  'Risk and expected impact: {{risk}} — [WRITE: affected users or services, and any expected outage or degradation]',
  '',
  'Why this must occur during RCP',
  '[WRITE: the business or operational need and any time-sensitive deadline or obligation]',
  '',
  'Impact of deferring until after RCP',
  '[WRITE: the consequence of waiting until after {{period end}}, with supporting dates or evidence]',
  '',
  '{{other night questions}}',
  '',
  'The attached PDF contains the implementation plan, risk and impact analysis, backout plan, and pre-production and post-implementation testing details. The proposed window includes live work, testing and backout within permitted hours on one calendar day.',
  '',
  'If you approve, please reply with:',
  '',
  '“I approve the RCP request for change {{change number}}, as described in the attached PDF, for the proposed window of {{window}}.”',
  '',
  'If you need additional information or require changes before approving, please identify them in your reply.',
  '',
  'I will attach your approval email to the change record before submission. Implementation remains subject to the remaining required reviews and authorization.',
  '',
  'Thank you,',
  '{{sender name}}',
  '{{sender contact}}',
  '',
  'Attachment: {{change number}} — Change Record.pdf',
].join('\n');

const PLACEHOLDER_PATTERN = /\{\{\s*([^{}\n]+?)\s*\}\}/g;
// The extra-questions line together with the blank line after it, so leaving it out leaves no double gap.
const OTHER_NIGHT_LINE_PATTERN = /^[ \t]*\{\{\s*other night questions\s*\}\}[ \t]*(?:\n[ \t]*(?=\n|$))?\n?/im;

/** One placeholder's value, and what to ask for when it is missing. */
export interface RcpEmailValue {
  value: string;
  /** What the email says is missing; null when an empty value is right (nobody to add). */
  missingDescription: string | null;
}

/** The names of the placeholders a text uses, in lower case. */
export function listUsedPlaceholders(text: string): Set<string> {
  return new Set([...text.matchAll(PLACEHOLDER_PATTERN)].map((placeholderMatch) => placeholderMatch[1].toLowerCase()));
}

/**
 * The email with every placeholder filled in. One with no value, or a name the app does not know, becomes a
 * [CONFIRM: …], so a gap is always visible and never sent as {{raw text}}.
 */
export function fillRcpEmailTemplate(template: string, values: Readonly<Record<string, RcpEmailValue>>, otherNightQuestions: string): string {
  const valueByName = new Map(Object.entries(values).map(([name, value]) => [name.toLowerCase(), value]));
  const questionsBlock = otherNightQuestions.trim() ? `${otherNightQuestions.trim()}\n\n` : '';
  return template
    .replace(OTHER_NIGHT_LINE_PATTERN, () => questionsBlock)
    .replace(PLACEHOLDER_PATTERN, (_placeholder, name: string) => {
      const emailValue = valueByName.get(name.toLowerCase());
      if (emailValue === undefined) return `[CONFIRM: ${name}]`;
      if (emailValue.missingDescription === null) return emailValue.value;
      return emailValue.value.trim() || `[CONFIRM: ${emailValue.missingDescription}]`;
    })
    .trimEnd();
}
