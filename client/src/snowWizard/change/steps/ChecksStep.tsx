// ChecksStep.tsx — "Risk check & final checks": where the change stands, then 1. the Copilot Risk Check on the real
// ticket (needed), then 2. every Release Management check still open, each with one fix.
//
// The AI moment is Toolbox's own Risk Check (RiskCheckSection), run on the change as ServiceNow holds it with its tasks
// and evidence — the owner's request: Toolbox's AI interaction, guided. It is needed on every change (owner, Dec 12:
// "it's what ensures the ticket is actually ready to submit"), so Next waits for it. The final checks below are 039's
// shared engine; a writing gap is fixed by the Risk Check's own fix round, and a check that needs a value gets one
// button to its step, whose Next then comes straight back here. Checks that already pass are folded away (Q9), so the
// screen shows only what is left to do.
// "Could not check" is never a pass: it holds Next until the user says they understand and want to go on.

import { isReady, type ReadinessItem, type ReadinessItemState } from '../../../views/SnowHub/guided/changeReadiness.ts';
import { hasRunRiskCheck, listRiskCheckChangeNumbers, recordRiskCheckRun, type ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import { useState } from 'react';

import { describeCheckFollowUp, isHandledLater } from '../checkFollowUps.ts';
import { isWritingCheck, resolveFixStepId } from '../draftReadinessFacts.ts';
import { fetchChangeForModify } from '../modifyLoad.ts';
import { runReadinessFix, type ReadinessFixTarget } from '../readinessFixes.ts';
import WritingEditor from '../WritingEditor.tsx';
import type { CreatedChangeSaver } from '../useCreatedChangeSaver.ts';
import FixSaveStatus from './FixSaveStatus.tsx';
import RiskCheckSection from './RiskCheckSection.tsx';

/** The checks also need the checklist, built once for the whole job. */
export interface ChecksStepProps extends ChangeStepProps {
  items: ReadinessItem[] | null;
  /** A new change's saver: fixes made here go to its created changes at once. Absent (a modify) ⇒ saved on the last step. */
  saver?: CreatedChangeSaver;
}

/** Each state in words, so it never depends on colour. */
const STATE_WORDS: Readonly<Record<ReadinessItemState, string>> = {
  done: 'Done',
  needsAction: 'Needs action',
  notApplicable: 'Not needed',
  couldNotCheck: 'Could not check',
};

/** What a one-click fix is doing, or what it did, for one check. */
type FixStatus = { kind: 'running' } | { kind: 'done'; message: string } | { kind: 'failed'; message: string };

/** The changes a one-click fix runs on: the change a modify loaded, or every change a new change made. */
async function resolveFixTargets(session: ChecksStepProps['session']): Promise<ReadinessFixTarget[]> {
  if (session.modify?.changeSysId) return [{ changeNumber: session.modify.changeNumber, changeSysId: session.modify.changeSysId }];
  const changeNumbers = session.modify ? [session.modify.changeNumber] : session.createdChanges.map((createdChange) => createdChange.changeNumber);
  const targets: ReadinessFixTarget[] = [];
  for (const changeNumber of changeNumbers) targets.push({ changeNumber, changeSysId: (await fetchChangeForModify(changeNumber)).changeSysId });
  return targets;
}

/** One check: its state, its reason, and its one fix — or, when nothing here can fix it, how it does get done. */
function CheckLine({ item, changeNumber, fixStatus, onFix }: { item: ReadinessItem; changeNumber: string; fixStatus?: FixStatus; onFix: (item: ReadinessItem) => void }) {
  const followUp = describeCheckFollowUp(item, changeNumber);
  const hasFixButton = item.state === 'needsAction' && item.action !== null && !isWritingCheck(item) && (followUp?.isFixButtonUseful ?? true);
  return (
    <li className={styles.checkItem}>
      <div className={styles.checkHeader}>
        <span className={styles.statePill} data-state={item.state}>{STATE_WORDS[item.state]}</span>
        <span>{item.label}</span>
      </div>
      <p className={styles.hint}>{item.reason}</p>
      {item.state === 'needsAction' && isWritingCheck(item) ? <p className={styles.hint}>The Risk Check above rewrites this.</p> : null}
      {followUp?.notes.map((note) => <p key={note} className={styles.hint}>{note}</p>)}
      {hasFixButton && item.action ? (
        <div className={styles.buttonRow}>
          <button type="button" className={styles.secondaryButton} disabled={fixStatus?.kind === 'running'} onClick={() => onFix(item)}>
            {fixStatus?.kind === 'running' ? 'Fixing in ServiceNow…' : item.action.label}
          </button>
        </div>
      ) : null}
      {fixStatus?.kind === 'done' ? <p className={styles.successText} role="status">{`✓ ${fixStatus.message}`}</p> : null}
      {fixStatus?.kind === 'failed' ? <p className={styles.errorText} role="status">{`✗ Not fixed: ${fixStatus.message}`}</p> : null}
    </li>
  );
}

/** "1 check needs action. 2 more are handled when you save or when a reply comes back." — only the parts that apply. */
function describeOpenChecks(actionNowCount: number, handledLaterCount: number): string {
  const sentences: string[] = [];
  if (actionNowCount > 0) sentences.push(`${actionNowCount} check${actionNowCount === 1 ? ' needs' : 's need'} action.`);
  if (handledLaterCount > 0) {
    sentences.push(`${actionNowCount > 0 ? `${handledLaterCount} more` : `${handledLaterCount} check${handledLaterCount === 1 ? '' : 's'}`} `
      + `${handledLaterCount === 1 ? 'is' : 'are'} handled when you save or when a reply comes back — see the notes below.`);
  }
  return sentences.join(' ');
}

/** The "go on anyway" acknowledgement, shown only while something is not done. */
function Acknowledgement({ items, session, updateSession }: Pick<ChecksStepProps, 'session' | 'updateSession'> & { items: ReadinessItem[] }) {
  const hasUnchecked = items.some((item) => item.state === 'couldNotCheck');
  return (
    <div className={styles.card}>
      {hasUnchecked ? <p className={styles.noticeText}>Some checks could not be made. The last step stays locked until you tick the box below.</p> : null}
      <label className={styles.checkboxRow}>
        <input type="checkbox" checked={session.areChecksAcknowledged} onChange={(changeEvent) => updateSession({ areChecksAcknowledged: changeEvent.target.checked })} />
        I understand these are not all done, and Release Management may send the change back. Go on anyway.
      </label>
      <p className={styles.hint}>This covers the checks above only. The Copilot Risk Check is still needed.</p>
    </div>
  );
}

/** True for a check that passes: done, or not needed for this change. */
function isPassing(item: ReadinessItem): boolean {
  return item.state === 'done' || item.state === 'notApplicable';
}

/** "✓ … run on CHG2", or that it is still needed — said in words, never by colour alone. */
function describeRiskCheckStatus(session: ChecksStepProps['session']): string {
  if (!hasRunRiskCheck(session)) return '○ Copilot Risk Check: not run yet. It is needed before you can go on.';
  const checkedNumbers = listRiskCheckChangeNumbers(session).filter((changeNumber) => (session.riskCheckedChangeNumbers ?? []).includes(changeNumber));
  return `✓ Copilot Risk Check: run on ${checkedNumbers.join(' and ')}.`;
}

/** The top of the step: how many checks pass, and whether the Risk Check has been run. */
function StatusSummary({ items, session }: { items: ReadinessItem[]; session: ChecksStepProps['session'] }) {
  const passingCount = items.filter(isPassing).length;
  const scoreText = `${passingCount} of ${items.length} checks pass`;
  return (
    <section className={styles.card} aria-label="Where this change stands">
      <div className={styles.checksScore}>
        <span className={styles.cardTitle}>{scoreText}</span>
        <progress className={styles.checksMeter} value={passingCount} max={items.length} aria-label={scoreText} />
      </div>
      <p className={hasRunRiskCheck(session) ? styles.successText : styles.noticeText}>{describeRiskCheckStatus(session)}</p>
    </section>
  );
}

/** The checks that already pass, folded away so the open ones stand out. */
function PassingChecks({ items, changeNumber }: { items: ReadinessItem[]; changeNumber: string }) {
  if (items.length === 0) return null;
  return (
    <details className={styles.card}>
      <summary className={styles.hint}>{`See the ${items.length} check${items.length === 1 ? '' : 's'} that pass`}</summary>
      <ul className={styles.itemList} aria-label="Checks that pass">
        {items.map((item) => <CheckLine key={item.id} item={item} changeNumber={changeNumber} onFix={() => undefined} />)}
      </ul>
    </details>
  );
}

/**
 * "Save these edits to CHG…": hand edits to the writing are saved on this explicit button rather than on every
 * keystroke or each time a box loses focus — a person editing several boxes gets one write and one clear status, and
 * nothing is written half-typed. Pressing Next saves anything still unsaved too, so an edit cannot be left behind.
 */
function WritingSaveFooter({ saver }: { saver: CreatedChangeSaver }) {
  const hasUnsaved = saver.unsavedChangeNumbers.length > 0;
  return (
    <div>
      {hasUnsaved ? (
        <div className={styles.buttonRow}>
          <button type="button" className={styles.actionButton} onClick={() => saver.requestSave('writing')}>
            {`Save these edits to ${saver.unsavedChangeNumbers.join(' and ')}`}
          </button>
          <span className={styles.hint}>Not saved yet. Pressing Next saves them too.</span>
        </div>
      ) : null}
      <FixSaveStatus fixId="writing" saver={saver} />
    </div>
  );
}

/** The writing boxes: saved here on a new change, or on the last step of a modify. */
function ChecksWritingEditor({ crg, saver }: { crg: ChecksStepProps['crg']; saver?: CreatedChangeSaver }) {
  if (!saver?.isActive) return <WritingEditor crg={crg} title="Edit the writing yourself (saved on the last step)" isOpenAtStart={false} />;
  return <WritingEditor crg={crg} title="Edit the writing yourself" isOpenAtStart={false} footer={<WritingSaveFooter saver={saver} />} />;
}

/** Step: the Risk Check, then the Release Management checks. */
export default function ChecksStep({ items, saver, ...stepProps }: ChecksStepProps) {
  const { session, updateSession, goToStep } = stepProps;
  const [fixStatusById, setFixStatusById] = useState<Record<string, FixStatus>>({});

  /**
   * A "fix now" runs right here on the change in ServiceNow, then the checks read the change again (GH #475: these used
   * to send the user to a step that could not fix them); any other fix opens the step that holds its value.
   */
  async function handleFix(item: ReadinessItem) {
    if (!item.action) return;
    if (item.action.kind !== 'fixNow') { goToStep(resolveFixStepId(item.action), { shouldReturnHere: true }); return; }
    const fixId = item.action.fixId;
    setFixStatusById((current) => ({ ...current, [item.id]: { kind: 'running' } }));
    try {
      const message = await runReadinessFix(fixId, await resolveFixTargets(session));
      setFixStatusById((current) => ({ ...current, [item.id]: { kind: 'done', message } }));
      updateSession({ readinessRefreshCount: (session.readinessRefreshCount ?? 0) + 1 });
    } catch (fixError) {
      setFixStatusById((current) => ({ ...current, [item.id]: { kind: 'failed', message: fixError instanceof Error ? fixError.message : String(fixError) } }));
    }
  }

  const isSavedAtOnce = Boolean(saver?.isActive);
  const riskCheckSection = (
    <RiskCheckSection crg={stepProps.crg} session={session} heading="1. 🛡️ Copilot Risk Check (needed)"
      onChangeDates={() => goToStep('environments', { shouldReturnHere: true })}
      onReviewUsed={(changeNumber) => updateSession(recordRiskCheckRun(session, changeNumber))}
      onChangeFieldsApplied={isSavedAtOnce && saver ? () => saver.requestSave('riskCheck') : undefined}
      saveStatus={isSavedAtOnce && saver ? <FixSaveStatus fixId="riskCheck" saver={saver} /> : null} />
  );
  const writingEditor = <ChecksWritingEditor crg={stepProps.crg} saver={saver} />;
  if (items === null) return <div><p className={styles.hint} role="status">Checking your change…</p>{riskCheckSection}{writingEditor}</div>;
  const changeNumber = session.modify?.changeNumber ?? '';
  const handledLaterCount = items.filter((item) => isHandledLater(item, changeNumber)).length;
  const actionNowCount = items.filter((item) => item.state === 'needsAction').length - handledLaterCount;
  const isAllReady = isReady(items);
  const openItems = items.filter((item) => !isPassing(item));
  return (
    <div>
      <StatusSummary items={items} session={session} />
      {riskCheckSection}
      {writingEditor}
      <h3 className={styles.cardTitle}>2. Fix what’s left</h3>
      <p className={styles.stepIntro}>These are the checks Release Management makes before approving a change.</p>
      {isAllReady
        ? <p className={styles.successText}>Everything that applies is done. This change should pass review.</p>
        : <p className={styles.noticeText}>{describeOpenChecks(actionNowCount, handledLaterCount)}</p>}
      {openItems.length > 0 ? (
        <ul className={styles.itemList} aria-label="Checks">
          {openItems.map((item) => <CheckLine key={item.id} item={item} changeNumber={changeNumber} fixStatus={fixStatusById[item.id]} onFix={(fixItem) => { void handleFix(fixItem); }} />)}
        </ul>
      ) : null}
      <PassingChecks items={items.filter(isPassing)} changeNumber={changeNumber} />
      {isAllReady ? null : <Acknowledgement items={items} session={session} updateSession={updateSession} />}
    </div>
  );
}
