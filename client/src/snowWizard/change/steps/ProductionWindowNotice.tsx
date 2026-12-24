// ProductionWindowNotice.tsx — Says straight away when the Production dates are not allowed in the restricted change period.

import type { CrgDraftState } from '../changeDraft.ts';
import styles from '../ChangeWizard.module.css';
import { readBrokenWindowRule, type PlannedWindow } from '../productionWindow.ts';

interface ProductionWindowNoticeProps {
  draft: CrgDraftState;
  /** Puts an allowed window into the date boxes; offered only where the boxes are. */
  onUseWindow?: (allowedWindow: PlannedWindow) => void;
  /** Opens the step with the date boxes; offered where they are not. */
  onChangeDates?: () => void;
}

/** The broken rule in words and its one fix; nothing when the dates are allowed. */
export default function ProductionWindowNotice({ draft, onUseWindow, onChangeDates }: ProductionWindowNoticeProps) {
  const brokenRule = readBrokenWindowRule(draft);
  if (brokenRule === null) return null;
  const { reason, nextWindow } = brokenRule;
  return (
    <div role="note" aria-label="Production dates not allowed">
      <p className={styles.noticeText}>
        {`These Production dates are not allowed in the restricted change period: ${reason} Settle the dates first, because the `
          + 'writing quotes them and Copilot cannot fix them. To keep them, ask Change Management.'}
      </p>
      <div className={styles.buttonRow}>
        {onUseWindow && nextWindow ? (
          <button type="button" className={styles.secondaryButton}
            onClick={() => onUseWindow({ plannedStartDate: nextWindow.plannedStartDate, plannedEndDate: nextWindow.plannedEndDate })}>
            {`Use the next allowed night: ${nextWindow.label}`}
          </button>
        ) : null}
        {onChangeDates ? <button type="button" className={styles.secondaryButton} onClick={onChangeDates}>Change the dates</button> : null}
      </div>
    </div>
  );
}
