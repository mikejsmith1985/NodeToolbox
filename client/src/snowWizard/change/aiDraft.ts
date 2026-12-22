// aiDraft.ts — The "Let AI write it" round (pure): one prompt asking for the change's seven texts, and a reader that
// turns the pasted reply into suggestions to accept.
//
// Framework-first: Toolbox's own AI Assist prompt and reply parser (buildAiAssistPromptText, parseAiAssistChgResponse),
// so the Wizard and Toolbox write to the same Formula Card rules. The AI writes TEXT only — every pick-from-a-list
// value stays as the user (or their template) set it (owner's decision). Nothing is written until accepted.
// The same round also times the tasks (owner, Dec 12: a new change needs only two Copilot rounds, this one and the Risk
// Check): the prompt ends with the timing round's own fill-in table, and one pasted reply is split into the writing
// and the timings, each read by its own reader. A follow-up asks only for what is still missing, of either.

import { CHG_TEXT_FIELD_LABELS, type ChgTextFieldKey } from '../../views/SnowHub/chgFormula/formulaCard.ts';
import {
  appendChgDraftReply, buildAiAssistPromptText, buildChgFieldsFollowUp, isChgReplySplitIntoDrafts, parseAiAssistChgResponse,
} from '../../views/SnowHub/hooks/useAiAssist.ts';
import { buildMultiChangeNote, buildWizardPromptContext, hasSeveralChanges } from './aiRounds.ts';
import { applyChangeTextField, readChangeTextFields, readSelectedIssues, type CrgDraftState, type CrgHook } from './changeDraft.ts';
import type { JiraEvidenceAttachment } from './jiraEvidence.ts';
import {
  buildEnvironmentTimelines, buildWritingRoundTimingSection, listUntimedCards, readTaskTimelineReply, splitTimelineFromReply, type TaskTimelineReply,
} from './taskTimeline.ts';

/** The draft setters an accepted suggestion writes through — the same ones the screens use. */
export type AiDraftWriters = Pick<CrgHook['actions'], 'updateGeneratedField' | 'setChgPlanningContent'>;

/** One proposed text for one field, shown beside what is there now. */
export interface AiDraftSuggestion {
  suggestionId: string;
  fieldLabel: string;
  currentText: string;
  suggestedText: string;
  apply: (writers: AiDraftWriters) => void;
}

/** A pasted reply, read. */
export interface AiDraftReply {
  isUsable: boolean;
  message: string;
  suggestions: AiDraftSuggestion[];
  /** For the same Copilot chat: the form again, or only the texts the reply left out; '' when nothing is missing (GH #499). */
  followUpPrompt: string;
}

const NOT_A_DRAFT_MESSAGE = 'That reply does not look like the Copilot draft — paste the follow-up below into the same Copilot chat, then paste its reply here.';
const NOTHING_NEW_MESSAGE = 'The reply is in, but everything it suggested is already written the same way.';
// Added when the reply left some of the seven texts out; the follow-up asks the same chat for only those.
const TEXTS_LEFT_OUT_NOTE = ' Some texts were left out — paste the follow-up below into the same Copilot chat.';
// Added when the reply wrote a draft per environment: only the first was read, and the follow-up asks for one set.
const DRAFT_PER_ENVIRONMENT_NOTE = ' The reply wrote a separate draft for each environment, so only the first was read — '
  + 'paste the follow-up below into the same Copilot chat to get one set of texts for every change.';
// Every text the drafting prompt asks for.
const ASKED_FIELD_KEYS = Object.keys(CHG_TEXT_FIELD_LABELS) as ChgTextFieldKey[];
// Overrides the shared [CONFIRM: ...] rule for the Wizard: a marker left in the text fails the Formula Card checks and
// sends the user hunting through steps to delete it (GH #468). Asking questions in the chat instead made every change a
// long back-and-forth for non-technical users (owner, Dec 21: "minimize how many questions we ask"), so the AI now writes
// every field from the facts given and the standard deployment method below, and asks nothing.
export const BEST_GUESS_INSTRUCTION = 'Do not ask me any questions and do not write [CONFIRM: ...] placeholders. Write every '
  + 'field now, in this one reply, making your best judgement from the facts above. Where a detail is not given, describe '
  + 'the standard method below rather than leaving it out.';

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
    + 'workflow input. Name each repository and application from the Jira work and change tasks above.',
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

// The four texts Copilot most often left unread: each is asked for by name, and sub-points must be list lines, because a
// sub-heading on its own line ("Risk", "Impact") is how a reply's later fields used to get lost.
const ALL_FIELDS_INSTRUCTION = 'Write all seven fields — RISK_AND_IMPACT, IMPLEMENTATION_PLAN, TEST_PLAN and BACKOUT_PLAN '
  + 'included, never skipped or summarised. Inside a field, write sub-points as numbered or bulleted lines, never as a '
  + 'heading on a line of its own.';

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

/**
 * The whole prompt: Toolbox's seven-field AI Assist prompt, seeded with the chosen Jira work, the change's own picks
 * (category, type, environments, planning answers) and its task timeline as facts, the test evidence on each issue, and
 * anything already written — then, for every task not timed yet, the timing table to fill in after the seven texts.
 */
export function buildAiDraftPrompt(draft: CrgDraftState, jiraEvidence: readonly JiraEvidenceAttachment[] = []): string {
  const selectedIssues = readSelectedIssues(draft);
  // The Jira details are already in the base prompt, so the record facts do not repeat them: carrying them twice is
  // what took this prompt past Copilot's 128,000-character limit (GH #475). Toolbox's own Enhance prompt does the same.
  const promptContext = { ...buildWizardPromptContext(draft), jiraSourceText: undefined };
  const timingSection = buildWritingRoundTimingSection(draft);
  return [
    buildAiAssistPromptText(selectedIssues, readChangeTextFields(draft), promptContext),
    ...buildMultiChangeNote(draft), ...describeEvidenceByIssue(draft, jiraEvidence), '',
    timingSection.length > 0 ? TIMELINE_FROM_TABLE_INSTRUCTION : TIMELINE_INSTRUCTION, '',
    ...STANDARD_DEPLOYMENT_LINES, '', ALL_FIELDS_INSTRUCTION, '', BEST_GUESS_INSTRUCTION,
    ...timingSection,
  ].join('\n');
}

/**
 * How this change's replies are read: only a change raised for several environments can get a draft per environment
 * back, so only then is the "one set for every environment" follow-up ever offered (owner, Dec 21).
 */
function readReplyOptions(draft: CrgDraftState) {
  return { canHoldSeveralDrafts: hasSeveralChanges(draft) };
}

/**
 * Reads a pasted reply into one suggestion per text, skipping any that already say the same thing. Each text is found
 * by its label or by the heading Google's AI Mode writes instead. A reply that left texts out, or could not be read,
 * carries a follow-up for the same chat asking for just those — a missing text is never guessed (GH #499).
 */
export function readAiDraftReply(replyText: string, draft: CrgDraftState): AiDraftReply {
  const readOptions = readReplyOptions(draft);
  const parsedFields = parseAiAssistChgResponse(replyText, readOptions);
  const parsedFieldKeys = ASKED_FIELD_KEYS.filter((fieldKey) => Boolean(parsedFields[fieldKey]));
  const followUpPrompt = buildChgFieldsFollowUp(replyText, ASKED_FIELD_KEYS, readOptions);
  if (parsedFieldKeys.length === 0) return { isUsable: false, message: NOT_A_DRAFT_MESSAGE, suggestions: [], followUpPrompt };
  const currentFields = readChangeTextFields(draft);
  const suggestions = parsedFieldKeys
    .filter((fieldKey) => parsedFields[fieldKey] !== currentFields[fieldKey].trim())
    .map((fieldKey): AiDraftSuggestion => {
      const suggestedText = parsedFields[fieldKey] as string;
      return {
        suggestionId: fieldKey, fieldLabel: CHG_TEXT_FIELD_LABELS[fieldKey], currentText: currentFields[fieldKey], suggestedText,
        apply: (writers) => applyChangeTextField(writers, fieldKey, suggestedText),
      };
    });
  const foundMessage = suggestions.length === 0 ? NOTHING_NEW_MESSAGE
    : `Found ${suggestions.length} ${suggestions.length === 1 ? 'field' : 'fields'} to fill in. Untick any you don't want, then fill them in.`;
  const followUpNote = isChgReplySplitIntoDrafts(replyText, readOptions) ? DRAFT_PER_ENVIRONMENT_NOTE : TEXTS_LEFT_OUT_NOTE;
  return { isUsable: true, message: followUpPrompt ? `${foundMessage}${followUpNote}` : foundMessage, suggestions, followUpPrompt };
}

// ── One round: the writing and the task timings from one reply ──

/** What a round remembers between pastes, so a follow-up's reply completes the earlier ones (GH #499). */
export interface AiDraftRoundMemory {
  /** The writing replies so far while a writing follow-up is out; '' otherwise. */
  pendingWritingReplies: string;
  /** True once a reply gave all seven texts, so a later paste of timings alone does not ask for the writing again. */
  isWritingComplete: boolean;
}

/** One paste read: the writing suggestions, the timings, what to tell the user, and what to ask next. */
export interface AiDraftRoundRead {
  /** The writing read from this paste, or null when it carried none and none is owed. */
  writing: AiDraftReply | null;
  /** The timings read from this paste, or null when it carried none and none is owed. */
  timing: TaskTimelineReply | null;
  message: string;
  /** One follow-up for the same chat, asking only for what is still missing; '' when nothing is. */
  followUpPrompt: string;
  memory: AiDraftRoundMemory;
}

/** A fresh round: nothing pasted yet. */
export const EMPTY_AI_DRAFT_ROUND_MEMORY: AiDraftRoundMemory = { pendingWritingReplies: '', isWritingComplete: false };

const TIMINGS_ONLY_MESSAGE = 'The task timings are in, but the writing is not — paste the follow-up below into the same Copilot chat.';
const NO_TIMINGS_MESSAGE = 'The reply did not time the tasks — paste the follow-up below into the same Copilot chat.';
// Joins two follow-ups so the chat answers both in one reply.
const BOTH_MISSING_OPENING = 'Two things are still missing. Answer both, one after the other, in one reply.';
const FIRST_PART_HEADING = 'FIRST — the writing:';
const SECOND_PART_HEADING = 'THEN — the task timings:';

/** The follow-ups as one prompt: either alone, or both with a line saying to answer them together. */
export function combineRoundFollowUps(writingFollowUp: string, timingFollowUp: string): string {
  if (writingFollowUp === '' || timingFollowUp === '') return writingFollowUp || timingFollowUp;
  return [BOTH_MISSING_OPENING, '', FIRST_PART_HEADING, writingFollowUp, '', SECOND_PART_HEADING, timingFollowUp].join('\n');
}

/** True when the text holds at least one of the seven writing fields. */
function hasWritingFields(replyText: string, draft: CrgDraftState): boolean {
  const parsedFields = parseAiAssistChgResponse(replyText, readReplyOptions(draft));
  return ASKED_FIELD_KEYS.some((fieldKey) => Boolean(parsedFields[fieldKey]));
}

/**
 * The timings in this paste, or the ask for them when tasks are still untimed. Null when the paste has none and no
 * task is waiting for one (every task was already timed, or there are no tasks).
 */
function readRoundTimings(timelineText: string, draft: CrgDraftState): TaskTimelineReply | null {
  const windowDate = buildEnvironmentTimelines(draft)[0]?.plannedStartDate ?? '';
  const hasTimelineText = timelineText.trim() !== '';
  if (!hasTimelineText && listUntimedCards(draft.changeTasks).length === 0) return null;
  const timingReply = readTaskTimelineReply(timelineText, draft.changeTasks, windowDate);
  return hasTimelineText ? timingReply : { ...timingReply, message: NO_TIMINGS_MESSAGE };
}

/** The writing in this paste read with the replies before it, or null when it has none and the writing is done. */
function readRoundWriting(remainingText: string, draft: CrgDraftState, memory: AiDraftRoundMemory, hasTimings: boolean) {
  if (memory.isWritingComplete && !hasWritingFields(remainingText, draft)) return { writing: null, memory };
  const writingSource = appendChgDraftReply(memory.pendingWritingReplies, remainingText, readReplyOptions(draft));
  const writing = readAiDraftReply(writingSource, draft);
  const isWaitingOnFollowUp = writing.isUsable && writing.followUpPrompt !== '';
  const nextMemory = {
    pendingWritingReplies: isWaitingOnFollowUp ? writingSource : '',
    isWritingComplete: memory.isWritingComplete || (writing.isUsable && !isWaitingOnFollowUp),
  };
  // Timings alone are a good start, not a wrong paste: say what is in and what is still to come.
  const shownWriting = !writing.isUsable && hasTimings ? { ...writing, message: TIMINGS_ONLY_MESSAGE } : writing;
  return { writing: shownWriting, memory: nextMemory };
}

/**
 * Reads one paste of the "Copilot writes it" round: the timing table is split off and read by the timing reader, the
 * rest by the writing reader (with the replies before it, so a follow-up completes them). The follow-up asks only for
 * what is still missing — texts, timings, or both — and nothing missing is ever guessed.
 */
export function readAiDraftRound(replyText: string, draft: CrgDraftState, memory: AiDraftRoundMemory): AiDraftRoundRead {
  const { timelineText, remainingText } = splitTimelineFromReply(replyText, draft.changeTasks);
  const timing = readRoundTimings(timelineText, draft);
  const { writing, memory: nextMemory } = readRoundWriting(remainingText, draft, memory, Boolean(timing?.isUsable));
  const message = [writing?.message ?? '', timing?.message ?? ''].filter((messagePart) => messagePart !== '').join(' ');
  const followUpPrompt = combineRoundFollowUps(writing?.followUpPrompt ?? '', timing?.followUpPrompt ?? '');
  return { writing, timing, message, followUpPrompt, memory: nextMemory };
}
