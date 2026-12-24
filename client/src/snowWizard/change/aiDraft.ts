// aiDraft.ts — The "Let AI write it" round's reader (pure): turns the pasted reply into the texts to fill in. The
// prompt that asks for the reply is aiDraftPrompt.ts.
//
// Framework-first: Toolbox's own AI Assist reply parser (parseAiAssistChgResponse), so the Wizard and Toolbox read a
// reply the same way. The AI writes TEXT only — every pick-from-a-list value stays as the user (or their template) set
// it (owner's decision). Pasting the reply fills the texts in at once; each can be put back (owner, Dec 24).
// The same round also times the tasks (owner, Dec 12: a new change needs only two Copilot rounds, this one and the Risk
// Check): the prompt ends with the timing round's own fill-in table, and one pasted reply is split into the writing
// and the timings, each read by its own reader. A follow-up asks only for what is still missing, of either.

import { CHG_TEXT_FIELD_LABELS, type ChgTextFieldKey } from '../../views/SnowHub/chgFormula/formulaCard.ts';
import {
  appendChgDraftReply, buildChgFieldsFollowUp, isChgReplySplitIntoDrafts, parseAiAssistChgResponse,
} from '../../views/SnowHub/hooks/useAiAssist.ts';
import { hasSeveralChanges } from './aiRounds.ts';
import { applyChangeTextField, readChangeTextFields, type CrgDraftState, type CrgHook } from './changeDraft.ts';
import {
  buildEnvironmentTimelines, listUntimedCards, readTaskTimelineReply, splitTimelineFromReply, type TaskTimelineReply,
} from './taskTimeline.ts';

/** The draft setters an accepted suggestion writes through — the same ones the screens use. */
export type AiDraftWriters = Pick<CrgHook['actions'], 'updateGeneratedField' | 'setChgPlanningContent'>;

/** One proposed text for one field, shown beside what is there now. */
export interface AiDraftSuggestion {
  suggestionId: ChgTextFieldKey;
  fieldLabel: string;
  currentText: string;
  suggestedText: string;
  apply: (writers: AiDraftWriters) => void;
  /** Writes back what the box held when the reply was read. */
  putBack: (writers: AiDraftWriters) => void;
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
        putBack: (writers) => applyChangeTextField(writers, fieldKey, currentFields[fieldKey]),
      };
    });
  const foundMessage = suggestions.length === 0 ? NOTHING_NEW_MESSAGE
    : `Found ${suggestions.length} ${suggestions.length === 1 ? 'field' : 'fields'} in Copilot’s answer.`;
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
