// CreateResultStep.tsx — The last step. A new change: "All done" — what is in ServiceNow, its test evidence, and Save as
// template. A modify: what will be saved, then the save, its failures, and Try again.
//
// A new change was created on "Create in ServiceNow" and every fix since was saved as it was made (owner, Dec 12), so
// its last step writes nothing by itself: it is a summary with one finish line. Only if something is still unsaved (a
// write that failed, or an edit made on a step without pressing Next) does it show that, with what would change and a
// "Save to ServiceNow now" button — through the same saver as every other fix, so nothing is written twice. A modify
// keeps its single explicit "Save the change" (useFinishRunner). Each change links to ServiceNow, lists its tasks
// exactly as the user built them, its evidence result and the notes reported (outages, PRB links). When the test
// evidence is missing, its own card sweeps Jira and attaches it.

import { useEffect, useState } from 'react';

import { buildEvidenceArchiveName } from '../../../views/SnowHub/testEvidence/evidenceBundle.ts';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import type { ChangeWizardStepId } from '../changeWizardSteps.ts';
import { CHANGE_WIZARD_STEP_TITLES } from '../changeWizardSteps.ts';
import styles from '../ChangeWizard.module.css';
import { buildChangeLink, type CreatedChangeSummary } from '../createOutcome.ts';
import { loadSnowUrl } from '../../shell/wizardSettings.ts';
import type { PlanEnvironmentKey } from '../ctaskEnvironmentPlan.ts';
import type { EvidenceSweepReport } from '../evidenceSweep.ts';
import { EVIDENCE_ATTACHED } from '../evidenceUpload.ts';
import { planModifyTaskWrites } from '../modifyTasks.ts';
import { readSavePreview, type SavePreviewRow } from '../savePreview.ts';
import TemplateSaveCard from '../TemplateSaveCard.tsx';
import type { CreatedChangeSaver } from '../useCreatedChangeSaver.ts';
import type { FinishRunner } from '../useFinishRunner.ts';
import type { TemplateLibrary } from '../useTemplateLibrary.ts';
import EvidenceSweepCard from './EvidenceSweepCard.tsx';
import FixSaveStatus from './FixSaveStatus.tsx';

/** Each environment's tasks, as the user built them, in their order. */
export type TaskNamesByEnvironment = Partial<Record<PlanEnvironmentKey, string[]>>;

/** The last step also needs the runner, each change's tasks, the edited steps and the files chosen. */
export interface CreateResultStepProps extends ChangeStepProps {
  runner: FinishRunner;
  /** The tasks each environment's change will carry, from the cards as they stand now. */
  taskNamesByEnvironment: TaskNamesByEnvironment;
  editedStepIds: readonly ChangeWizardStepId[];
  evidenceFileCount: number;
  /** The template library, for saving this change's picks as a template — the one place templates are saved. */
  library: TemplateLibrary;
  /** A new change's saver: what is still unsaved, and the way to save it. Absent on a modify. */
  saver?: CreatedChangeSaver;
}

const TEMPLATE_TIP = 'Doing one like this again? Save its picks as a template below, so your next change starts from them.';

/** "Tasks: Deploy, Smoke test", or that the change has none. */
function describeTasks(taskNames: readonly string[] | undefined): string {
  return taskNames && taskNames.length > 0 ? `Tasks: ${taskNames.join(', ')}` : 'Tasks: none';
}

/** What saving a modify will do. */
function ModifySummary({ crg, session, editedStepIds, evidenceFileCount }: CreateResultStepProps) {
  const editedTitles = editedStepIds.map((stepId) => CHANGE_WIZARD_STEP_TITLES[stepId]);
  const taskWrites = planModifyTaskWrites(crg.state.changeTasks, session.modify?.existingTasks ?? []);
  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>
        {'Save to '}
        {session.modify ? <a href={buildChangeLink(loadSnowUrl(), session.modify.changeNumber)} target="_blank" rel="noreferrer">{session.modify.changeNumber}</a> : null}
      </h3>
      <p className={styles.hint}>{editedTitles.length > 0 ? `Steps you changed: ${editedTitles.join(', ')}.` : 'You have not changed any step.'}</p>
      <p className={styles.hint}>{`Tasks to update: ${taskWrites.updates.length}. New tasks to add: ${taskWrites.creates.length}. Evidence files: ${evidenceFileCount}.`}</p>
    </div>
  );
}

// Long writing is cut short in the table; the whole text is on hover and in the step that holds it.
const PREVIEW_TEXT_LIMIT = 160;

/** A long text cut to the table's width, marked as cut. */
function shortenText(fullText: string): string {
  return fullText.length > PREVIEW_TEXT_LIMIT ? `${fullText.slice(0, PREVIEW_TEXT_LIMIT)}…` : fullText;
}

/** What the read of one change's preview came back with, tagged with the draft it was made for. */
interface PreviewAnswer {
  rows: SavePreviewRow[] | null;
  failureText: string;
}

/** Before saving: each piece of writing that will change on this change, as it is now beside what will be saved. */
function SavePreview({ crg, createdChange }: Pick<CreateResultStepProps, 'crg'> & { createdChange: CreatedChangeSummary }) {
  const [answer, setAnswer] = useState<PreviewAnswer>({ rows: null, failureText: '' });
  const draft = crg.state;
  useEffect(() => {
    let isCurrent = true;
    readSavePreview(draft, createdChange)
      .then((rows) => { if (isCurrent) setAnswer({ rows, failureText: '' }); })
      .catch((readError: unknown) => { if (isCurrent) setAnswer({ rows: [], failureText: readError instanceof Error ? readError.message : String(readError) }); });
    return () => { isCurrent = false; };
  }, [draft, createdChange]);
  if (answer.failureText) return <p className={styles.hint}>{`Could not read ${createdChange.changeNumber} to preview it (${answer.failureText}). Saving still works.`}</p>;
  if (answer.rows === null) return <p className={styles.hint}>Reading what is there now…</p>;
  if (answer.rows.length === 0) return <p className={styles.hint}>The writing already matches — saving updates the tasks and evidence.</p>;
  return (
    <details open>
      <summary className={styles.hint}>{`See what will change (${answer.rows.length})`}</summary>
      <table className={styles.gridTable} aria-label={`What will change on ${createdChange.changeNumber}`}>
        <thead><tr><th>Field</th><th>In ServiceNow now</th><th>After saving</th></tr></thead>
        <tbody>
          {answer.rows.map((row) => (
            <tr key={row.label}>
              <td>{row.label}</td>
              <td title={row.nowText}>{row.nowText ? shortenText(row.nowText) : '(empty)'}</td>
              <td title={row.afterText}>{row.afterText ? shortenText(row.afterText) : '(empty)'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/**
 * A new change with work not in ServiceNow yet: which changes, what would change on each, and one button to save it —
 * shown only when something truly is unsaved.
 */
function UnsavedWorkCard({ crg, session, saver }: Pick<CreateResultStepProps, 'crg' | 'session'> & { saver: CreatedChangeSaver }) {
  const unsavedChanges = session.createdChanges.filter((createdChange) => saver.unsavedChangeNumbers.includes(createdChange.changeNumber));
  return (
    <div className={styles.card} role="region" aria-label="Not saved yet">
      <p className={styles.noticeText}>{`Some of your edits are not in ServiceNow yet: ${saver.unsavedChangeNumbers.join(' and ')}.`}</p>
      {unsavedChanges.map((createdChange) => <SavePreview key={createdChange.changeNumber} crg={crg} createdChange={createdChange} />)}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={() => saver.requestSave('leftover')}>Save to ServiceNow now</button>
      </div>
      <FixSaveStatus fixId="leftover" saver={saver} />
    </div>
  );
}

/** A new change's last step: what is in ServiceNow, its evidence, and anything still to save. */
function AllDoneSummary(props: CreateResultStepProps) {
  const { session, saver } = props;
  const hasUnsaved = Boolean(saver && saver.unsavedChangeNumbers.length > 0);
  const isEvidenceMissing = listChangesWithoutEvidence(session).length > 0;
  return (
    <div>
      {saver && hasUnsaved ? <UnsavedWorkCard crg={props.crg} session={session} saver={saver} /> : null}
      {!hasUnsaved && !isEvidenceMissing ? <p className={styles.successText}>All done. Everything below is in ServiceNow.</p> : null}
      {!hasUnsaved && isEvidenceMissing ? <p className={styles.noticeText}>Everything is in ServiceNow except the test evidence. Add it below.</p> : null}
      <p className={styles.hint}>{TEMPLATE_TIP}</p>
      <ul className={styles.itemList} aria-label="What is in ServiceNow">
        {session.createdChanges.map((createdChange) => <CreatedChangeCard key={createdChange.changeNumber} createdChange={createdChange} session={session} />)}
      </ul>
      {session.outcomeNotes.map((outcomeNote) => <p key={outcomeNote} className={styles.hint}>{`• ${outcomeNote}`}</p>)}
      <EvidenceRetryCard crg={props.crg} session={session} updateSession={props.updateSession} />
    </div>
  );
}

/** One change that now exists, with its link, the tasks it was made with, and evidence. */
function CreatedChangeCard({ createdChange, session }: { createdChange: CreatedChangeSummary } & Pick<CreateResultStepProps, 'session'>) {
  const evidenceResult = session.evidenceResults[createdChange.changeNumber];
  const builtTaskNames = createdChange.environmentLabel ? session.taskNamesByEnvironment?.[createdChange.environmentLabel] : undefined;
  return (
    <li className={styles.card}>
      <h3 className={styles.cardTitle}>
        {`${createdChange.environmentLabel ?? 'Change'}: `}
        <a href={buildChangeLink(loadSnowUrl(), createdChange.changeNumber)} target="_blank" rel="noreferrer">{createdChange.changeNumber}</a>
      </h3>
      {session.mode === 'create' ? <p className={styles.hint}>{describeTasks(builtTaskNames)}</p> : null}
      <p className={styles.hint}>{evidenceResult === undefined ? 'Evidence: none attached.' : evidenceResult === EVIDENCE_ATTACHED ? `Test evidence: attached as ${buildEvidenceArchiveName(createdChange.changeNumber, new Date())}.` : `Evidence not attached: ${evidenceResult}`}</p>
    </li>
  );
}

/** The changes that do not have their test evidence yet. */
function listChangesWithoutEvidence(session: CreateResultStepProps['session']): string[] {
  return session.createdChanges
    .map((createdChange) => createdChange.changeNumber)
    .filter((changeNumber) => session.evidenceResults[changeNumber] !== EVIDENCE_ATTACHED);
}

/**
 * Everything else went through but the evidence did not: put it on now, from the Jira issues as they are now (so test
 * results added there since are picked up) and any files chosen from this computer.
 */
function EvidenceRetryCard({ crg, session, updateSession }: Pick<CreateResultStepProps, 'crg' | 'session' | 'updateSession'>) {
  // Once swept, the card stays on screen with its confirmation, even though the evidence is no longer missing.
  const [sweptChangeNumbers, setSweptChangeNumbers] = useState<string[]>([]);
  const missingChangeNumbers = listChangesWithoutEvidence(session);
  const changeNumbers = sweptChangeNumbers.length > 0 ? sweptChangeNumbers : missingChangeNumbers;
  if (changeNumbers.length === 0) return null;
  function recordSweep(report: EvidenceSweepReport) {
    setSweptChangeNumbers(changeNumbers);
    updateSession({ evidenceResults: { ...session.evidenceResults, ...report.results } });
  }
  return (
    <div role="region" aria-label="Add the test evidence">
      {missingChangeNumbers.length > 0 ? <p className={styles.noticeText}>{`Test evidence is not on ${missingChangeNumbers.join(', ')} yet.`}</p> : null}
      <EvidenceSweepCard changeNumbers={changeNumbers} issueKeys={[...crg.state.selectedIssueKeys]} onSwept={recordSweep} />
    </div>
  );
}

/** A modify's save: what was saved, the notes, and any failure with its retry. */
function OutcomeReport(props: CreateResultStepProps) {
  const { session, runner } = props;
  const failureText = session.failureText;
  const isEvidenceMissing = listChangesWithoutEvidence(session).length > 0;
  return (
    <div>
      {failureText === null && !isEvidenceMissing ? <p className={styles.successText}>All done. Everything below is in ServiceNow.</p> : null}
      {failureText === null && isEvidenceMissing ? <p className={styles.noticeText}>Saved — only the test evidence is missing. Add it below.</p> : null}
      {failureText === null ? <p className={styles.hint}>{TEMPLATE_TIP}</p> : null}
      <ul className={styles.itemList} aria-label="What was made">
        {session.createdChanges.map((createdChange) => <CreatedChangeCard key={createdChange.changeNumber} createdChange={createdChange} session={session} />)}
      </ul>
      {session.outcomeNotes.map((outcomeNote) => <p key={outcomeNote} className={styles.hint}>{`• ${outcomeNote}`}</p>)}
      {failureText !== null ? (
        <div className={styles.card}>
          <p className={styles.errorText}>{`Not everything worked: ${failureText}`}</p>
          <div className={styles.buttonRow}>
            <button type="button" className={styles.actionButton} onClick={runner.startSave}>Try saving again</button>
          </div>
        </div>
      ) : null}
      <EvidenceRetryCard crg={props.crg} session={session} updateSession={props.updateSession} />
    </div>
  );
}

/** Both values of every value changed in ServiceNow since the change was loaded, before anything is overwritten. */
function ConflictPanel({ runner }: Pick<CreateResultStepProps, 'runner'>) {
  if (runner.phase.kind !== 'conflicts') return null;
  return (
    <div className={styles.card} role="alertdialog" aria-label="Changed in ServiceNow">
      <p className={styles.noticeText}>Someone changed this in ServiceNow after you loaded it. Saving now puts your values back over theirs.</p>
      <table className={styles.gridTable}>
        <thead><tr><th>Value</th><th>When you loaded it</th><th>In ServiceNow now</th></tr></thead>
        <tbody>
          {runner.phase.conflicts.map((conflict) => (
            <tr key={conflict.fieldLabel}><td>{conflict.fieldLabel}</td><td>{conflict.loadedValue || '(empty)'}</td><td>{conflict.serviceNowValue || '(empty)'}</td></tr>
          ))}
        </tbody>
      </table>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={runner.confirmSave}>Save mine anyway</button>
        <button type="button" className={styles.secondaryButton} onClick={runner.cancelSave}>Don&apos;t save</button>
      </div>
    </div>
  );
}

/** The last step. */
export default function CreateResultStep(props: CreateResultStepProps) {
  const { session, runner } = props;
  const hasAttempted = session.createdChanges.length > 0 || session.failureText !== null;
  return (
    <div>
      {runner.phase.kind === 'working' ? <p className={styles.hint} role="status">{runner.phase.message}</p> : null}
      {session.mode === 'create' ? <AllDoneSummary {...props} /> : null}
      {session.mode === 'modify' ? <ConflictPanel runner={runner} /> : null}
      {session.mode === 'modify' && hasAttempted ? <OutcomeReport {...props} /> : null}
      {session.mode === 'modify' && !hasAttempted ? <ModifySummary {...props} /> : null}
      <TemplateSaveCard crg={props.crg} session={session} updateSession={props.updateSession} library={props.library} />
    </div>
  );
}
