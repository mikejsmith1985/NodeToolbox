// RiskCheckSection.tsx — Toolbox's own Risk Check, run on the real ticket: the change and every one of its CTASKs.
//
// The owner asked for Toolbox's AI interaction, unchanged, just guided. This mounts Toolbox's ExistingChgRiskCheck
// (the Modify CHG check: one prompt per round covering the change and its tasks, a review with gaps, a fix round, and
// CTASK backout plans written to ServiceNow on request). Change-field fixes land in this job's draft. On a new change
// they are then saved to its created changes at once (owner, Dec 12); a modify writes them with its own Save, exactly
// as Modify CHG's are written by its Save.

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';

import type { ChgTextFieldKey } from '../../../views/SnowHub/chgFormula/formulaCard.ts';
import type { AiAssistPromptSession } from '../../../views/SnowHub/tabs/AiAssistPromptModal.tsx';
import { ExistingChgRiskCheck } from '../../../views/SnowHub/tabs/ExistingChgRiskCheck.tsx';
import { buildWizardPromptContext } from '../aiRounds.ts';
import { applyChangeTextField, DRAFT_ENVIRONMENTS, readChangeTextFields, readEnabledPlanEnvironments, type CrgDraftState } from '../changeDraft.ts';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import type { PlanEnvironmentKey } from '../ctaskEnvironmentPlan.ts';
import { fetchChangeForModify } from '../modifyLoad.ts';
import { readBrokenWindowRule } from '../productionWindow.ts';
import PromptRound from '../PromptRound.tsx';
import ProductionWindowNotice from './ProductionWindowNotice.tsx';

/** One change the check can run on. */
interface RiskCheckTarget {
  changeNumber: string;
  environmentLabel: PlanEnvironmentKey | null;
  /** Known for a loaded change; looked up by number otherwise. */
  changeSysId?: string;
}

const PRODUCTION_LABELS: readonly (PlanEnvironmentKey | null)[] = ['PRD', 'PFIX'];

/**
 * The changes the check can run on: a new change's created ones (Production first — it is held to the most rules),
 * or the change a modify loaded. Empty before anything exists in ServiceNow.
 */
function listRiskCheckTargets(session: ChangeStepProps['session'], draft: CrgDraftState): RiskCheckTarget[] {
  if (session.mode === 'modify') {
    return session.modify ? [{ changeNumber: session.modify.changeNumber, environmentLabel: readEnabledPlanEnvironments(draft)[0] ?? null, changeSysId: session.modify.changeSysId }] : [];
  }
  const targets = session.createdChanges.map((createdChange) => ({ changeNumber: createdChange.changeNumber, environmentLabel: createdChange.environmentLabel }));
  return [...targets].sort((first, second) => Number(PRODUCTION_LABELS.includes(second.environmentLabel)) - Number(PRODUCTION_LABELS.includes(first.environmentLabel)));
}

/** The configuration item the change on this environment carries: its own, else the change's. */
function readTargetConfigItem(draft: CrgDraftState, environmentLabel: PlanEnvironmentKey | null) {
  const environment = DRAFT_ENVIRONMENTS.find(({ label }) => label === environmentLabel);
  const environmentItem = environment ? draft[environment.stateKey].configItem : null;
  return environmentItem?.sysId ? environmentItem : draft.chgBasicInfo.configItem;
}

/** The change's id, looked up by number when the job does not hold it. */
function useTargetSysId(target: RiskCheckTarget | undefined) {
  const [answer, setAnswer] = useState<{ changeNumber: string; changeSysId: string; failureText: string } | null>(null);
  const targetNumber = target?.changeNumber ?? '';
  const knownSysId = target?.changeSysId ?? '';
  useEffect(() => {
    if (targetNumber === '' || knownSysId !== '') return undefined;
    let isCurrent = true;
    fetchChangeForModify(targetNumber)
      .then((loadedChange) => { if (isCurrent) setAnswer({ changeNumber: targetNumber, changeSysId: loadedChange.changeSysId, failureText: '' }); })
      .catch((readError: unknown) => { if (isCurrent) setAnswer({ changeNumber: targetNumber, changeSysId: '', failureText: readError instanceof Error ? readError.message : String(readError) }); });
    return () => { isCurrent = false; };
  }, [targetNumber, knownSysId]);
  if (!target) return { changeSysId: '', failureText: '' };
  if (target.changeSysId) return { changeSysId: target.changeSysId, failureText: '' };
  return answer?.changeNumber === target.changeNumber ? answer : { changeSysId: '', failureText: '' };
}

interface InlineRoundProps {
  /** The change being checked, put in the saved prompt file's name. */
  changeNumber: string;
  promptSession: AiAssistPromptSession;
  onClose: () => void;
  /** A used reply closes the round; its result is kept on the page by the caller. */
  onApplied: (statusMessage: string) => void;
  /** Every reply the Risk Check used, even one that still has a follow-up — the sign the check has been run. */
  onReplyUsed?: () => void;
  /** The round has opened, so what the last one did is no longer the news. */
  onOpened?: () => void;
}

/**
 * One Risk Check round drawn on the page, like every other AI round in the Wizard — never Toolbox's pop-up (owner:
 * "embedded or a pop-up, not both"). A reply that is used closes the round by itself; one that is not stays open with
 * the reason, and "Close this round" is there for a change of mind. A reply that left rows out or strayed from the form
 * keeps the round open with a follow-up for the same Copilot chat (GH #499), whose reply is read here too.
 */
function InlineRound({ changeNumber, promptSession, onClose, onApplied, onReplyUsed, onOpened }: InlineRoundProps) {
  // Once per round: each round is drawn with its own key, so opening another one mounts this again.
  useEffect(() => { onOpened?.(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);
  const readReply = (replyText: string) => {
    const { statusMessage, wasApplied, followUpPrompt = '' } = promptSession.applyReply(replyText);
    if (wasApplied) onReplyUsed?.();
    if (wasApplied && followUpPrompt === '') onApplied(statusMessage);
    return { message: statusMessage, followUpPrompt };
  };
  return (
    <div>
      {promptSession.roundTitle ? <h4 className={styles.cardTitle}>{promptSession.roundTitle}</h4> : null}
      <p className={styles.hint}>{promptSession.instructions}</p>
      <PromptRound promptText={promptSession.promptText} readButtonLabel={promptSession.applyButtonLabel}
        fileLabel={`${changeNumber} ${promptSession.roundTitle ?? 'risk check'}`} onReadReply={readReply} />
      <div className={styles.buttonRow}><button type="button" className={styles.secondaryButton} onClick={onClose}>Close this round</button></div>
    </div>
  );
}

/** Said beside Copilot's verdict while the planned window is not allowed: no answer of Copilot's can clear that. */
const OPEN_WINDOW_TEXT = 'Copilot checks the writing only. The planned dates still break the restricted change period rule — see the note above.';
const DEFAULT_HEADING = '🛡️ Copilot Risk Check — on the real ticket';

/** The Risk Check's inputs: the draft and session, plus what the checks step listens for. */
export interface RiskCheckSectionProps extends Pick<ChangeStepProps, 'crg' | 'session'> {
  /** The card's heading; the checks step numbers it as the first thing to do. */
  heading?: string;
  /**
   * Called with the change's number whenever the Risk Check uses a pasted reply. Only a review that exists can have a
   * reply used (its fix and re-check rounds work from it), so this is the sign the check has been run on that change.
   */
  onReviewUsed?: (changeNumber: string) => void;
  /**
   * Called after the Risk Check puts its fixes to the change's writing into the draft. On a new change the checks step
   * saves them to ServiceNow straight away; absent ⇒ they wait for the job's Save, as on a modify.
   */
  onChangeFieldsApplied?: () => void;
  /** Shown at the foot of the card: whether those fixes reached ServiceNow. */
  saveStatus?: ReactNode;
  /** Opens the step that holds the planned dates, for a window the restricted period does not allow. */
  onChangeDates?: () => void;
}

const SAVED_LATER_HINT = 'The same Risk Check as Toolbox: it reads the change and every CTASK from ServiceNow. Fixes to the change\'s writing land here and are saved on the last step; backout plans for tasks are written straight to ServiceNow when you press their button.';
const SAVED_AT_ONCE_HINT = 'The same Risk Check as Toolbox: it reads the change and every CTASK from ServiceNow. Fixes to the change\'s writing are saved to ServiceNow as soon as you apply them; backout plans for tasks are written when you press their button.';

/** The Risk Check, on the change the user picks. */
export default function RiskCheckSection({ crg, session, heading = DEFAULT_HEADING, onReviewUsed, onChangeFieldsApplied, saveStatus = null, onChangeDates }: RiskCheckSectionProps) {
  const pickerId = useId();
  const targets = listRiskCheckTargets(session, crg.state);
  const [chosenNumber, setChosenNumber] = useState('');
  const [roundResultText, setRoundResultText] = useState('');
  const target = targets.find((candidate) => candidate.changeNumber === chosenNumber) ?? targets[0];
  const { changeSysId, failureText } = useTargetSysId(target);
  const draft = crg.state;
  const promptContext = useMemo(() => buildWizardPromptContext(draft), [draft]);
  const fieldValues = useMemo(() => readChangeTextFields(draft), [draft]);

  if (!target) {
    return (
      <section className={styles.card} aria-labelledby="risk-check-heading">
        <h3 id="risk-check-heading" className={styles.cardTitle}>{heading}</h3>
        <p className={styles.hint}>The Risk Check runs on the real ticket, once your change is in ServiceNow.</p>
      </section>
    );
  }
  const isProduction = PRODUCTION_LABELS.includes(target.environmentLabel);
  const applyChangeFields = (fields: Partial<Record<ChgTextFieldKey, string>>) => {
    const fieldEntries = Object.entries(fields) as Array<[ChgTextFieldKey, string]>;
    fieldEntries.forEach(([fieldKey, fieldText]) => applyChangeTextField(crg.actions, fieldKey, fieldText));
    if (fieldEntries.length > 0) onChangeFieldsApplied?.();
    return fieldEntries.length;
  };
  return (
    <section className={styles.card} aria-labelledby="risk-check-heading">
      <h3 id="risk-check-heading" className={styles.cardTitle}>{heading}</h3>
      <p className={styles.hint}>{onChangeFieldsApplied ? SAVED_AT_ONCE_HINT : SAVED_LATER_HINT}</p>
      {targets.length > 1 ? (
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={pickerId}>Check which change?</label>
          <select id={pickerId} className={styles.selectField} value={target.changeNumber} onChange={(changeEvent) => setChosenNumber(changeEvent.target.value)}>
            {targets.map((candidate) => <option key={candidate.changeNumber} value={candidate.changeNumber}>{`${candidate.environmentLabel ?? 'Change'} — ${candidate.changeNumber}`}</option>)}
          </select>
          <p className={styles.hint}>Production is first: it is held to the most rules. The writing is shared, so a fix covers both changes.</p>
        </div>
      ) : null}
      {isProduction ? <ProductionWindowNotice draft={draft} onChangeDates={onChangeDates} /> : null}
      {failureText ? <p className={styles.errorText}>{`Could not open ${target.changeNumber} for the check: ${failureText}`}</p> : null}
      {changeSysId ? (
        <ExistingChgRiskCheck
          key={changeSysId}
          changeSysId={changeSysId}
          changeConfigItem={readTargetConfigItem(draft, target.environmentLabel)}
          promptContext={promptContext}
          fieldValues={fieldValues}
          isProduction={isProduction}
          openRuleText={isProduction && readBrokenWindowRule(draft) !== null ? OPEN_WINDOW_TEXT : ''}
          onApplyChangeFields={applyChangeFields}
          renderPromptSession={(promptSession, onClose) => (
            <InlineRound key={promptSession.promptText} changeNumber={target.changeNumber} onOpened={() => setRoundResultText('')} promptSession={promptSession} onClose={onClose}
              onReplyUsed={() => onReviewUsed?.(target.changeNumber)}
              onApplied={(statusMessage) => { setRoundResultText(statusMessage); onClose(); }} />
          )}
        />
      ) : (failureText ? null : <p className={styles.hint} role="status">{`Opening ${target.changeNumber}…`}</p>)}
      {roundResultText ? <p className={styles.successText}>{roundResultText}</p> : null}
      {saveStatus}
    </section>
  );
}
