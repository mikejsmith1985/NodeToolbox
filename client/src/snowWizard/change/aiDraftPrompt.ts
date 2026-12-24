// aiDraftPrompt.ts — Builds the one prompt of the "Copilot writes it" round: the change's facts, how the team deploys, a
// checklist per field, and the exact reply form (pure).
//
// GH #544: the prompt used to be about 27,000 characters, so it went to Copilot in two messages, and it contradicted
// itself — "write [CONFIRM: ...]" and later "do not write [CONFIRM: ...]"; "never add health checks" and later "confirm
// health checks" — with the rule that wins at the very end. Now a usual change fits ONE Copilot message, every rule is
// said once, and the reply form is the last thing Copilot reads. The Formula Card is still the source of every
// checklist item, so the Wizard and Toolbox ask for the same content.

import { CODE_BLOCK_REPLY_INSTRUCTION } from '../../views/SnowHub/chgFormula/assistantReplyText.ts';
import { buildChgFactsText } from '../../views/SnowHub/chgFormula/chgPromptContext.ts';
import { CHG_TEXT_FIELD_LABELS, renderCompactGuidanceForField, type ChgTextFieldKey } from '../../views/SnowHub/chgFormula/formulaCard.ts';
import { buildIssueDetailText } from '../../views/SnowHub/hooks/useAiAssist.ts';
import { buildMultiChangeNote, buildWizardPromptContext } from './aiRounds.ts';
import { readChangeTextFields, readSelectedIssues, type CrgDraftState } from './changeDraft.ts';
import type { JiraEvidenceAttachment } from './jiraEvidence.ts';
import { buildWritingRoundTimingSection } from './taskTimeline.ts';

/** Each field in reply order: its label in the reply, and the shape its text must take. */
const FIELD_REPLY_FORMS: ReadonlyArray<{ fieldKey: ChgTextFieldKey; marker: string; replyShape: string }> = [
  { fieldKey: 'shortDescription', marker: 'SHORT_DESCRIPTION', replyShape: 'one line: domain | action | object | version or scope | environment' },
  { fieldKey: 'description', marker: 'DESCRIPTION', replyShape: 'one summary sentence, then numbered lines' },
  { fieldKey: 'justification', marker: 'JUSTIFICATION', replyShape: 'one summary sentence, then numbered lines' },
  { fieldKey: 'riskImpact', marker: 'RISK_AND_IMPACT', replyShape: 'the risk rating and why, then numbered lines' },
  { fieldKey: 'implementationPlan', marker: 'IMPLEMENTATION_PLAN', replyShape: 'numbered steps in time order, each with its time, who does it, what they do and the expected result' },
  { fieldKey: 'testPlan', marker: 'TEST_PLAN', replyShape: 'numbered lines: testing already done, checks in this environment, yes/no success criteria, monitoring' },
  { fieldKey: 'backoutPlan', marker: 'BACKOUT_PLAN', replyShape: 'numbered lines: triggers, who decides, restoration steps, then checks after the backout' },
];

const OPENING_LINES: readonly string[] = [
  'Write the seven text fields of one ServiceNow change request, ready to paste in, so it passes Release Management\'s review first time.',
  'Everything you need is in this message. The reply form is at the end.',
];

// Asking questions made every change a long back-and-forth (owner, Dec 21), and a marker left in the text fails the
// checks (GH #468), so the prompt asks nothing. It must still never invent a fact a reviewer would take as real.
export const BEST_GUESS_INSTRUCTION = 'Do not ask me any questions and do not leave placeholders such as [CONFIRM], TBD or blanks. '
  + 'Write every field now, in this one reply.';
const WRITING_RULES: readonly string[] = [
  'Writing rules:',
  `- ${BEST_GUESS_INSTRUCTION}`,
  '- Use the facts above. Never invent a name, date, time, count, record number, link or test result. Where a checklist item '
    + 'asks for a fact that is not given, write what the standard deployment method above says, or leave that detail out.',
  '- Where Jira text and the change record disagree (a date, for example), the change record is right.',
  '- Name the real people, groups, repositories, pull requests, branches and times given above. Never write "the team" or '
    + '"follow the runbook" where a name or a step is given.',
  '- Cover the checklist items in order, each as its own numbered or bulleted line — never as a heading on a line of its own.',
  '- Write all seven fields in full. RISK_AND_IMPACT, IMPLEMENTATION_PLAN, TEST_PLAN and BACKOUT_PLAN are required.',
];

/**
 * How the team deploys and backs out every release: by running its GitHub Actions deployment workflows (owner, Dec 21).
 * The Implementation, Test and Backout plans are written from this, so the AI never needs to ask how the work goes out.
 * The columns named here are the ones the team's own release page records per deployment (Release Doc "Deployment
 * Steps": repository, workflow run, branch, tag, job type, application, environment).
 */
export const STANDARD_DEPLOYMENT_LINES: readonly string[] = [
  'Standard deployment method (use it for the Implementation, Test and Backout plans):',
  '- Every deployment is done by running the application\'s GitHub Actions deployment workflow (workflow_dispatch) from '
    + 'its GitHub repository, for the release tag or branch being delivered, with the target environment chosen as the '
    + 'workflow input. Name each repository and application from the Jira work and change tasks above. When they give a '
    + 'branch, database name or execution type, those are the workflow inputs: use them exactly as written.',
  '- Implementation Plan: for each repository, the implementer confirms the pull request is merged and the release tag '
    + 'exists, runs the deployment workflow for this change\'s environment with that tag, watches the workflow run until '
    + 'every job succeeds (build, deploy, smoke test), records the workflow run link on the Implementation task, and stops '
    + 'and starts the backout if any job fails.',
  '- Test Plan: after the workflow run succeeds, the technical checkout confirms the deployed version/tag, health checks '
    + 'and smoke tests, and the logs and monitoring for errors; then the testing done in this environment against the Jira '
    + 'acceptance criteria, with the evidence named per Jira issue.',
  '- Backout Plan: the trigger is a failed workflow job, a failed checkout or a production error caused by the change; the '
    + 'change owner decides. The implementer re-runs the same deployment workflow with the previous release tag (the '
    + 'version that was live before this change) for the same environment, watches the run until every job succeeds, '
    + 'and the checkout is repeated to confirm the previous version is back and healthy. If the change includes a Liquibase '
    + '(database) change, which Prod Support deploys, name its rollback as a step run by Prod Support.',
];

// The plans must carry the timeline and the durations the CAB asks for, worked out from the task estimates above.
const TIMELINE_INSTRUCTION = 'The Implementation Plan must follow the task timeline above: the tasks in the order they run, each '
  + 'with its planned start and end, then the Implementation, Validation and Backout Duration and the window length, taken from '
  + 'the task estimates. Never write "not estimated", "TBD" or "unknown" for a duration — use the estimates given.';
// When this same reply times the tasks, the plan is worked out from the timings it gives in its own table.
const TIMELINE_FROM_TABLE_INSTRUCTION = 'The Implementation Plan must list the tasks in the order they run, each with its planned '
  + 'start and end inside the window, then the Implementation, Validation and Backout Duration and the window length — all worked '
  + 'out from the task timings you give in the TIMELINE table below. Never write "not estimated", "TBD" or "unknown" for a duration.';
// What the Test Plan must say about the evidence, so it is judged by the files rather than by the words alone.
const EVIDENCE_INSTRUCTION = 'The Test Plan must name every Jira issue key above with the evidence file(s) that show it was '
  + 'tested. For an issue with no file, say plainly that its test evidence is not attached yet; never cite evidence it does not have.';

/** The files each chosen Jira issue holds — the test evidence zipped onto the change — one line per issue. */
function describeEvidenceByIssue(draft: CrgDraftState, jiraEvidence: readonly JiraEvidenceAttachment[]): string[] {
  const issueLines = readSelectedIssues(draft).map((issue) => {
    const fileNames = jiraEvidence.filter((evidence) => evidence.issueKey === issue.key).map((evidence) => evidence.attachment.filename);
    return `  ${issue.key}: ${fileNames.length > 0 ? fileNames.join(', ') : 'no files — no test evidence for this issue'}`;
  });
  if (issueLines.length === 0) return [];
  return ['', 'Test evidence (the files on each Jira issue — they are zipped and attached to the change):', ...issueLines, EVIDENCE_INSTRUCTION];
}

/** Text already on the change, for Copilot to build on; nothing when every field is still empty. */
function describeExistingText(draft: CrgDraftState): string[] {
  const currentFields = readChangeTextFields(draft);
  const writtenForms = FIELD_REPLY_FORMS.filter(({ fieldKey }) => currentFields[fieldKey].trim() !== '');
  if (writtenForms.length === 0) return [];
  return [
    '', 'Already on the change (keep its facts, replace any generic wording):',
    ...writtenForms.map(({ fieldKey }) => `${CHG_TEXT_FIELD_LABELS[fieldKey]}: ${currentFields[fieldKey]}`),
  ];
}

/** What each field must cover, one line per Formula Card item. */
function describeFieldChecklists(): string[] {
  return ['What Release Management checks in each field:', ...FIELD_REPLY_FORMS.map(({ fieldKey, marker }) => `${marker}\n${renderCompactGuidanceForField(fieldKey)}`)];
}

/** The form to reply in, said last so it is the freshest instruction when Copilot starts to write. */
function describeReplyForm(): string[] {
  return [
    'Reply in exactly this form, with each label in capitals at the start of its own line, followed by a colon and the text:',
    '', ...FIELD_REPLY_FORMS.map(({ marker, replyShape }) => `${marker}: [${replyShape}]`), '', CODE_BLOCK_REPLY_INSTRUCTION,
  ];
}

/**
 * The whole prompt: the change's own picks and task timeline as facts, the chosen Jira work, the test evidence on each
 * issue and anything already written; then how the team deploys, what each field must cover, the writing rules and the
 * reply form — and, for every task not timed yet, the timing table to fill in after the seven texts.
 */
export function buildAiDraftPrompt(draft: CrgDraftState, jiraEvidence: readonly JiraEvidenceAttachment[] = []): string {
  // The Jira details are given once, below: carrying them twice took this prompt past Copilot's limit (GH #475).
  const promptContext = { ...buildWizardPromptContext(draft), jiraSourceText: undefined };
  const timingSection = buildWritingRoundTimingSection(draft);
  return [
    ...OPENING_LINES, '',
    buildChgFactsText(promptContext), ...buildMultiChangeNote(draft), '',
    'Jira work this change delivers:', buildIssueDetailText(readSelectedIssues(draft)),
    ...describeEvidenceByIssue(draft, jiraEvidence), ...describeExistingText(draft), '',
    ...STANDARD_DEPLOYMENT_LINES, '',
    ...describeFieldChecklists(), '',
    ...WRITING_RULES, `- ${timingSection.length > 0 ? TIMELINE_FROM_TABLE_INSTRUCTION : TIMELINE_INSTRUCTION}`, '',
    ...describeReplyForm(),
    ...timingSection,
  ].join('\n');
}
