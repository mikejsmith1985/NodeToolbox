// AiDraftStep.tsx — Step "Copilot writes it": copy one prompt, paste the reply, and every text and task timing in it goes
// straight into the change.
//
// Visible to everyone (no AI unlock in the Wizard). Pasting is the user's yes: every text is filled in at once, with no
// second button (owner, Dec 24 — the old "Fill in" button was missed, so a pasted answer looked ignored, GH #544). What
// each box held before is kept, so one text or all of them can be put back. Filled values carry no AI mark (FR-008).
// The same reply also times the tasks (owner, Dec 12): the timings go straight on the cards, and "When does each task
// run?" below shows the schedule to adjust. This step, not the tasks step, waits on them.

import { useMemo, useRef, useState } from 'react';

import { EMPTY_AI_DRAFT_ROUND_MEMORY, readAiDraftRound, type AiDraftRoundMemory, type AiDraftSuggestion } from '../aiDraft.ts';
import { buildAiDraftPrompt } from '../aiDraftPrompt.ts';
import type { PromptRoundOutcome } from '../PromptRound.tsx';
import { readChangeTextFields } from '../changeDraft.ts';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import type { JiraEvidenceAttachment } from '../jiraEvidence.ts';
import PromptRound from '../PromptRound.tsx';
import { applyTaskTimingReply } from '../taskTimeline.ts';
import { TaskScheduleSection } from './TaskTimelineSection.tsx';

/**
 * "write" fills the change from the Jira work; "polish" improves what is already written the way Release Management will
 * read it. Same round either way: one prompt, one reply, every text applied as it is pasted, with a way back.
 */
export type AiDraftPurpose = 'write' | 'polish';

/** The shared step props, plus what the round is for. */
export interface AiDraftStepProps extends ChangeStepProps {
  purpose?: AiDraftPurpose;
  /** Builds the prompt from the draft and the test evidence; defaults to the seven-field writing prompt. */
  buildPrompt?: (draft: ChangeStepProps['crg']['state'], jiraEvidence: readonly JiraEvidenceAttachment[]) => string;
  /** The files on the chosen Jira issues — the test evidence the Test Plan must name. */
  jiraEvidence?: readonly JiraEvidenceAttachment[];
}

const NO_JIRA_EVIDENCE: readonly JiraEvidenceAttachment[] = [];

const PURPOSE_WORDS: Readonly<Record<AiDraftPurpose, { intro: string; doneVerb: string }>> = {
  write: {
    intro: 'The quickest way through. Copilot writes the title, description, justification, risk and the three '
      + 'plans from the Jira work you chose and every choice you made on the steps before, and times every task. Those '
      + 'choices stay as they are. Paste its answer and every box below is filled in; you can put any of them back.',
    doneVerb: 'Filled in',
  },
  polish: {
    intro: 'Optional. Copilot reads everything you wrote the way Release Management will, and rewrites what '
      + 'would not pass. Paste its answer and every change is made right here; you can put any of them back.',
    doneVerb: 'Changed',
  },
};

/** "1 field", "3 fields". */
function countFields(fieldCount: number): string {
  return `${fieldCount} ${fieldCount === 1 ? 'field' : 'fields'}`;
}

interface FilledFieldsCardProps {
  filledFields: readonly AiDraftSuggestion[];
  doneVerb: string;
  onPutBack: (suggestionIds: readonly string[]) => void;
}

/** What the paste just filled in: a way to put one text, or all of them, back to what the box held before. */
function FilledFieldsCard({ filledFields, doneVerb, onPutBack }: FilledFieldsCardProps) {
  return (
    <div className={styles.card}>
      <p className={styles.successText} role="status">{`✓ ${doneVerb} ${countFields(filledFields.length)}. Read them in the boxes below and edit anything.`}</p>
      <details>
        <summary className={styles.hint}>See what was there before, or put it back</summary>
        <ul className={styles.itemList} aria-label="What Copilot filled in">
          {filledFields.map((filledField) => (
            <li key={filledField.suggestionId}>
              <strong>{filledField.fieldLabel}</strong>
              <p className={styles.compareText}>{filledField.currentText.trim() || '(it was empty)'}</p>
              <button type="button" className={styles.secondaryButton} onClick={() => onPutBack([filledField.suggestionId])}>{`Put back ${filledField.fieldLabel}`}</button>
            </li>
          ))}
        </ul>
        <div className={styles.buttonRow}>
          <button type="button" className={styles.secondaryButton} onClick={() => onPutBack(filledFields.map((filledField) => filledField.suggestionId))}>Put everything back</button>
        </div>
      </details>
    </div>
  );
}

/**
 * The texts a paste should fill in. While a follow-up is out, its answer is read together with the first reply, so a
 * text that was already filled in is left alone: the user may have edited it since.
 */
function chooseFieldsToFill(suggestions: readonly AiDraftSuggestion[], alreadyFilled: readonly AiDraftSuggestion[], isFollowUpAnswer: boolean): AiDraftSuggestion[] {
  if (!isFollowUpAnswer) return [...suggestions];
  return suggestions.filter((suggestion) => !alreadyFilled.some((filledField) => filledField.suggestionId === suggestion.suggestionId && filledField.suggestedText === suggestion.suggestedText));
}

/** Step: let the AI write the change from the chosen Jira work. */
export default function AiDraftStep({ crg, purpose = 'write', buildPrompt = buildAiDraftPrompt, jiraEvidence = NO_JIRA_EVIDENCE }: AiDraftStepProps) {
  const words = PURPOSE_WORDS[purpose];
  const [filledFields, setFilledFields] = useState<readonly AiDraftSuggestion[]>([]);
  const promptText = useMemo(() => buildPrompt(crg.state, jiraEvidence), [buildPrompt, crg.state, jiraEvidence]);
  // While a follow-up is out, the replies so far: its answer completes them rather than starting over (GH #499).
  const roundMemoryRef = useRef<AiDraftRoundMemory>(EMPTY_AI_DRAFT_ROUND_MEMORY);

  function handleReadReply(replyText: string): PromptRoundOutcome {
    const isFollowUpAnswer = roundMemoryRef.current.pendingWritingReplies !== '';
    const roundRead = readAiDraftRound(replyText, crg.state, roundMemoryRef.current);
    roundMemoryRef.current = roundRead.memory;
    if (roundRead.timing?.isUsable) applyTaskTimingReply(crg.actions.updateChangeTask, crg.state.changeTasks, roundRead.timing);
    if (roundRead.writing?.isUsable) {
      const fieldsToFill = chooseFieldsToFill(roundRead.writing.suggestions, filledFields, isFollowUpAnswer);
      fieldsToFill.forEach((suggestion) => suggestion.apply(crg.actions));
      // A follow-up's texts join the ones already filled; a fresh answer starts a new list of what can be put back.
      setFilledFields(isFollowUpAnswer ? [...filledFields, ...fieldsToFill] : fieldsToFill);
    }
    return { message: roundRead.message, followUpPrompt: roundRead.followUpPrompt };
  }

  function putBack(suggestionIds: readonly string[]) {
    const shownTexts = readChangeTextFields(crg.state);
    const isPuttingAllBack = suggestionIds.length > 1;
    filledFields.filter(({ suggestionId }) => suggestionIds.includes(suggestionId)).forEach((filledField) => {
      // "Put everything back" never throws away a text the user has edited since; its own button still can.
      if (isPuttingAllBack && shownTexts[filledField.suggestionId] !== filledField.suggestedText) return;
      filledField.putBack(crg.actions);
    });
    setFilledFields(filledFields.filter(({ suggestionId }) => !suggestionIds.includes(suggestionId)));
  }

  return (
    <div>
      <p className={styles.stepIntro}>{words.intro}</p>
      <PromptRound promptText={promptText} readButtonLabel="Read the reply" onReadReply={handleReadReply} />
      {filledFields.length > 0 ? <FilledFieldsCard filledFields={filledFields} doneVerb={words.doneVerb} onPutBack={putBack} /> : null}
      <TaskScheduleSection crg={crg} />
    </div>
  );
}
