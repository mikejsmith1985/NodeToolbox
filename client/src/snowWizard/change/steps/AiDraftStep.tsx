// AiDraftStep.tsx — Step "Let AI write it" (optional, right after choosing the Jira work): copy one prompt, paste the
// reply, and fill in every text and pick-from-a-list answer at once instead of typing them.
//
// Visible to everyone (no AI unlock in the Wizard). Every suggestion starts ticked; the user can untick any, and only
// the ticked ones are written, through the same setters the screens use. Filled values carry no AI mark (FR-008).
// The same reply also times the tasks (owner, Dec 12): the timings go straight on the cards, like the old timing round
// did, and "When does each task run?" below shows the schedule to adjust. This step, not the tasks step, now waits on them.

import { useEffect, useMemo, useRef, useState } from 'react';

import { NEXT_NEEDS_ATTRIBUTE } from '../../../components/GuidedFlow/missingField.ts';
import { EMPTY_AI_DRAFT_ROUND_MEMORY, readAiDraftRound, type AiDraftReply, type AiDraftRoundMemory } from '../aiDraft.ts';
import { buildAiDraftPrompt } from '../aiDraftPrompt.ts';
import type { PromptRoundOutcome } from '../PromptRound.tsx';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import type { JiraEvidenceAttachment } from '../jiraEvidence.ts';
import PromptRound from '../PromptRound.tsx';
import { applyTaskTimingReply } from '../taskTimeline.ts';
import { TaskScheduleSection } from './TaskTimelineSection.tsx';

/**
 * "write" fills empty fields from the Jira work (step 2 and the folded panels); "polish" improves what is already
 * written the way Release Management will read it (step 6). Same round either way: one prompt, one reply, every
 * proposed change shown as Now / AI suggests, applied in place with one button.
 */
export type AiDraftPurpose = 'write' | 'polish';

/** The shared step props, plus what the round is for. */
export interface AiDraftStepProps extends ChangeStepProps {
  purpose?: AiDraftPurpose;
  /** Builds the prompt from the draft and the test evidence; defaults to the seven-field writing prompt. */
  buildPrompt?: (draft: ChangeStepProps['crg']['state'], jiraEvidence: readonly JiraEvidenceAttachment[]) => string;
  /** The files on the chosen Jira issues — the test evidence the Test Plan must name. */
  jiraEvidence?: readonly JiraEvidenceAttachment[];
  /** Told how many of Copilot's texts were read but are not in the change yet, so the frame can say so beside Next. */
  onWaitingToFillChange?: (waitingFieldCount: number) => void;
}

const NO_JIRA_EVIDENCE: readonly JiraEvidenceAttachment[] = [];

const PURPOSE_WORDS: Readonly<Record<AiDraftPurpose, { intro: string; applyVerb: string; doneVerb: string }>> = {
  write: {
    intro: 'The quickest way through. Copilot writes the title, description, justification, risk and the three '
      + 'plans from the Jira work you chose and every choice you made on the steps before, and times every task. Those '
      + 'choices stay as they are. You see each text next to what is there now.',
    applyVerb: 'Fill in',
    doneVerb: 'Filled in',
  },
  polish: {
    intro: 'Optional. Copilot reads everything you wrote the way Release Management will, and rewrites what '
      + 'would not pass. You see each change next to what is there now, and one button applies them all right here.',
    applyVerb: 'Apply',
    doneVerb: 'Applied',
  },
};

/** "1 field", "3 fields". */
function countFields(fieldCount: number): string {
  return `${fieldCount} ${fieldCount === 1 ? 'field' : 'fields'}`;
}

/** One proposed change: what is there now beside what the AI suggests (just the suggestion when the field is empty). */
function SuggestionComparison({ suggestion }: { suggestion: AiDraftReply['suggestions'][number] }) {
  if (!suggestion.currentText.trim()) return <p className={styles.compareText}>{suggestion.suggestedText}</p>;
  return (
    <div className={styles.compareGrid}>
      <div><p className={styles.hint}>Now</p><p className={styles.compareText}>{suggestion.currentText}</p></div>
      <div><p className={styles.hint}>Copilot suggests</p><p className={styles.compareText}>{suggestion.suggestedText}</p></div>
    </div>
  );
}

/** Brings the "Fill in" card into view the moment a reply is read. */
function useScrollIntoViewOnce() {
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => { cardRef.current?.scrollIntoView?.({ block: 'center' }); }, []);
  return cardRef;
}

/**
 * The one button that fills in the ticked suggestions, with a tick for each under it. The button comes first and the
 * wording is folded: under seven full texts it sat two screens below the paste box, so the owner's reply was read but
 * never went into the boxes (GH #544).
 */
function SuggestionPicker({ draftReply, applyVerb, onFill }: { draftReply: AiDraftReply; applyVerb: string; onFill: (suggestionIds: string[]) => void }) {
  const [untickedIds, setUntickedIds] = useState<ReadonlySet<string>>(new Set());
  const cardRef = useScrollIntoViewOnce();
  const tickedIds = draftReply.suggestions.map((suggestion) => suggestion.suggestionId).filter((suggestionId) => !untickedIds.has(suggestionId));

  function toggle(suggestionId: string) {
    setUntickedIds((previousIds) => {
      const nextIds = new Set(previousIds);
      if (nextIds.has(suggestionId)) nextIds.delete(suggestionId); else nextIds.add(suggestionId);
      return nextIds;
    });
  }

  return (
    <div className={styles.card} ref={cardRef}>
      <p className={styles.noticeText}>Copilot’s answer is read, but it is not in your change yet. Press the button to put it in the boxes below.</p>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} disabled={tickedIds.length === 0} onClick={() => onFill(tickedIds)} {...{ [NEXT_NEEDS_ATTRIBUTE]: true }}>
          {`${applyVerb} ${countFields(tickedIds.length)}`}
        </button>
      </div>
      <ul className={styles.itemList} aria-label="What Copilot will fill in">
        {draftReply.suggestions.map((suggestion) => (
          <li key={suggestion.suggestionId}>
            <label className={styles.checkboxRow}>
              <input type="checkbox" checked={!untickedIds.has(suggestion.suggestionId)} onChange={() => toggle(suggestion.suggestionId)} />
              <span><strong>{suggestion.fieldLabel}</strong></span>
            </label>
            <details>
              <summary className={styles.hint}>{`See the wording for ${suggestion.fieldLabel}`}</summary>
              <SuggestionComparison suggestion={suggestion} />
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Step: let the AI write the change from the chosen Jira work. */
export default function AiDraftStep({ crg, purpose = 'write', buildPrompt = buildAiDraftPrompt, jiraEvidence = NO_JIRA_EVIDENCE, onWaitingToFillChange }: AiDraftStepProps) {
  const words = PURPOSE_WORDS[purpose];
  const [draftReply, setDraftReply] = useState<AiDraftReply | null>(null);
  const [filledCount, setFilledCount] = useState<number | null>(null);
  const promptText = useMemo(() => buildPrompt(crg.state, jiraEvidence), [buildPrompt, crg.state, jiraEvidence]);
  // While a follow-up is out, the replies so far: its answer completes them rather than starting over (GH #499).
  const roundMemoryRef = useRef<AiDraftRoundMemory>(EMPTY_AI_DRAFT_ROUND_MEMORY);

  const waitingFieldCount = draftReply?.suggestions.length ?? 0;
  useEffect(() => {
    onWaitingToFillChange?.(waitingFieldCount);
    return () => onWaitingToFillChange?.(0);
  }, [waitingFieldCount, onWaitingToFillChange]);

  function handleReadReply(replyText: string): PromptRoundOutcome {
    const roundRead = readAiDraftRound(replyText, crg.state, roundMemoryRef.current);
    roundMemoryRef.current = roundRead.memory;
    if (roundRead.timing?.isUsable) applyTaskTimingReply(crg.actions.updateChangeTask, crg.state.changeTasks, roundRead.timing);
    // A paste carrying only timings leaves the writing suggestions already shown in place.
    if (roundRead.writing !== null) {
      setFilledCount(null);
      setDraftReply(roundRead.writing.isUsable ? roundRead.writing : null);
    }
    return { message: roundRead.message, followUpPrompt: roundRead.followUpPrompt };
  }

  function fillTicked(suggestionIds: string[]) {
    draftReply?.suggestions.filter((suggestion) => suggestionIds.includes(suggestion.suggestionId)).forEach((suggestion) => suggestion.apply(crg.actions));
    setFilledCount(suggestionIds.length);
    setDraftReply(null);
  }

  return (
    <div>
      <p className={styles.stepIntro}>{words.intro}</p>
      <PromptRound promptText={promptText} readButtonLabel="Read the reply" onReadReply={handleReadReply} />
      {draftReply && draftReply.suggestions.length > 0 ? <SuggestionPicker draftReply={draftReply} applyVerb={words.applyVerb} onFill={fillTicked} /> : null}
      {filledCount !== null ? (
        <p className={styles.successText} role="status">{`✓ ${words.doneVerb} ${countFields(filledCount)}.`}</p>
      ) : null}
      <TaskScheduleSection crg={crg} />
    </div>
  );
}
