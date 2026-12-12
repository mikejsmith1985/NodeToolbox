// FixSaveStatus.tsx — One plain line saying whether a fix reached ServiceNow: saving, saved to which changes, or not
// saved with why and a way to try again (or, when someone else changed the change first, a choice of whose values win).

import styles from '../ChangeWizard.module.css';
import type { CreatedChangeSaver, FixSaveId } from '../useCreatedChangeSaver.ts';

/** The fix whose status to show, and the saver that holds it. */
export interface FixSaveStatusProps {
  fixId: FixSaveId;
  saver: CreatedChangeSaver;
}

/** Someone else changed the change in ServiceNow first: both values, then the user picks. */
function ConflictChoice({ fixId, saver }: FixSaveStatusProps) {
  const status = saver.statusByFix[fixId];
  if (status?.kind !== 'conflicts') return null;
  return (
    <div className={styles.card} role="alertdialog" aria-label="Changed in ServiceNow">
      <p className={styles.noticeText}>{`Not saved yet: someone changed ${status.changeNumber} in ServiceNow since the Wizard last saved it. Saving now puts your values over theirs.`}</p>
      <table className={styles.gridTable}>
        <thead><tr><th>Value</th><th>When the Wizard last saved it</th><th>In ServiceNow now</th></tr></thead>
        <tbody>
          {status.conflicts.map((conflict) => (
            <tr key={conflict.fieldLabel}><td>{conflict.fieldLabel}</td><td>{conflict.loadedValue || '(empty)'}</td><td>{conflict.serviceNowValue || '(empty)'}</td></tr>
          ))}
        </tbody>
      </table>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={() => saver.saveMineAnyway(fixId)}>Save mine anyway</button>
        <button type="button" className={styles.secondaryButton} onClick={() => saver.keepTheirs(fixId)}>Don&apos;t save</button>
      </div>
    </div>
  );
}

/** The status line for one fix; nothing before the fix has been saved once. */
export default function FixSaveStatus({ fixId, saver }: FixSaveStatusProps) {
  const status = saver.statusByFix[fixId];
  if (!status) return null;
  if (status.kind === 'saving') return <p className={styles.hint} role="status">Saving to ServiceNow…</p>;
  if (status.kind === 'saved') return <p className={styles.successText} role="status">{`✓ Saved to ${status.changeNumbers.join(' and ')}`}</p>;
  if (status.kind === 'conflicts') return <ConflictChoice fixId={fixId} saver={saver} />;
  return (
    <div className={styles.buttonRow} role="status">
      <span className={styles.errorText}>{`✗ Not saved: ${status.reason}`}</span>
      <button type="button" className={styles.secondaryButton} onClick={() => saver.requestSave(fixId)}>Try again</button>
    </div>
  );
}
