// RiskCheckReviewPanel.tsx — The pasted risk-check review, laid out so a person can read it (GH #395).

import { countConfirmPlaceholders, parseRiskCheckReview, type RiskCheckFinding } from '../chgFormula/riskCheckReview.ts';
import type { ChgTextFieldKey } from '../chgFormula/formulaCard.ts';
import styles from './CreateChgTab.module.css';

interface RiskCheckReviewPanelProps {
  /** The review part of the pasted reply (the corrections section has already been applied and removed). */
  reviewText: string;
  /** The seven drafted fields as they stand now, to show which still need a person's [CONFIRM: …] answers. */
  fieldValues: Readonly<Record<ChgTextFieldKey, string>>;
  /**
   * Opens the "fix these gaps" round. The review's questions go with it, for the assistant to ask in its chat.
   * Omitted, no fix button is offered.
   */
  onFixGaps?: () => void;
  /** Opens a fresh risk check of the change as it now stands. */
  onCheckAgain?: () => void;
  /** True once fields changed after this review was taken, so its findings may no longer hold. */
  isOutOfDate?: boolean;
  /** A rule outside this review that is still broken; said beside the verdict, which only covers the writing. */
  openRuleText?: string;
}

/** "1 gap", "2 gaps": the summary line reads as a sentence, not a template. */
function pluralise(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** One gap or failed gate question: what is wrong, and the fix when the reviewer gave one. */
function FindingItem({ finding }: { finding: RiskCheckFinding }) {
  return (
    <li className={styles.riskFindingItem}>
      <strong className={styles.riskFindingField}>{finding.field}</strong>
      {finding.detail ? <span className={styles.riskFindingDetail}>{finding.detail}</span> : null}
      {finding.fix ? (
        <span className={styles.riskFindingFix}>
          <span className={styles.riskFindingFixLabel}>Fix: </span>
          <span>{finding.fix}</span>
        </span>
      ) : null}
    </li>
  );
}

/** A folded list of findings a reviewer does not need to act on (passes, not-applicable). */
function FoldedFindings({ title, findings }: { title: string; findings: RiskCheckFinding[] }) {
  if (findings.length === 0) {
    return null;
  }
  return (
    <details className={styles.riskFoldedFindings}>
      <summary>{`${title} (${findings.length})`}</summary>
      <ul className={styles.riskFindingList}>
        {findings.map((finding) => <FindingItem finding={finding} key={`${title}-${finding.field}`} />)}
      </ul>
    </details>
  );
}

/**
 * A review taken before the change was updated: one next step, with its findings folded away. Shown in full, the old gaps
 * and their fix button invited a second fix round for text that was already fixed (GH #544).
 */
function OutOfDateReview({ openFindings, onCheckAgain }: { openFindings: RiskCheckFinding[]; onCheckAgain?: () => void }) {
  return (
    <div className={styles.riskCheckResult}>
      <p className={styles.riskCheckHeading}>Copilot risk review</p>
      <p className={styles.riskConfirmSummary}>
        This review is out of date — the change was updated after it was taken. Next: check again to see what is left.
      </p>
      {onCheckAgain !== undefined ? (
        <div className={styles.riskLoopActions}>
          <button className={styles.primaryButton} onClick={onCheckAgain} type="button">↻ Check again</button>
        </div>
      ) : null}
      <FoldedFindings findings={openFindings} title="What the last check found" />
    </div>
  );
}

/**
 * Leads with the verdict and the gaps, each with its fix, then the facts still waiting on a person, with
 * passes and not-applicable items folded away. A reply that is not in the checklist format is shown as
 * wrapped text rather than lost.
 */
export function RiskCheckReviewPanel({
  reviewText,
  fieldValues,
  onFixGaps,
  onCheckAgain,
  isOutOfDate = false,
  openRuleText = '',
}: RiskCheckReviewPanelProps) {
  const review = parseRiskCheckReview(reviewText);
  const gapFindings = review.findings.filter((finding) => finding.status === 'GAP');
  const failedGateFindings = review.findings.filter((finding) => finding.status === 'NO');
  const passedFindings = review.findings.filter((finding) => finding.status === 'PASS' || finding.status === 'YES');
  const notApplicableFindings = review.findings.filter((finding) => finding.status === 'N/A');
  // Facts only the owner has, and record fields to set in the form — neither is an AI rewrite, so neither is a gap.
  const infoFindings = review.findings.filter((finding) => finding.status === 'INFO');
  const recordFindings = review.findings.filter((finding) => finding.status === 'RECORD');
  const confirmCounts = countConfirmPlaceholders(fieldValues);
  if (isOutOfDate) {
    return <OutOfDateReview onCheckAgain={onCheckAgain} openFindings={[...gapFindings, ...failedGateFindings, ...infoFindings, ...recordFindings]} />;
  }
  const canFix = !review.isReady && (gapFindings.length > 0 || failedGateFindings.length > 0 || infoFindings.length > 0);

  return (
    <div className={styles.riskCheckResult}>
      <p className={styles.riskCheckHeading}>Copilot risk review</p>
      {review.verdict ? (
        <p className={review.isReady ? styles.riskVerdictReady : styles.riskVerdictNotReady}>{review.verdict}</p>
      ) : null}
      {openRuleText ? <p className={styles.riskConfirmSummary}>{openRuleText}</p> : null}
      {review.findings.length > 0 ? (
        <p className={styles.fieldLabel}>
          {[
            pluralise(gapFindings.length, 'gap', 'gaps'),
            ...(infoFindings.length > 0 ? [`${pluralise(infoFindings.length, 'question', 'questions')} for you`] : []),
            ...(recordFindings.length > 0 ? [pluralise(recordFindings.length, 'form field', 'form fields')] : []),
            `${passedFindings.filter((finding) => finding.status === 'PASS').length} passed`,
            `${notApplicableFindings.length} not applicable`,
          ].join(' · ')}
        </p>
      ) : null}
      {confirmCounts.length > 0 ? (
        <p className={styles.riskConfirmSummary}>
          {'Still to confirm: '}
          {confirmCounts.map((count) => `${count.fieldLabel} (${count.placeholderCount})`).join(', ')}
        </p>
      ) : null}
      {gapFindings.length > 0 ? (
        <ul aria-label="Gaps to fix" className={styles.riskFindingList}>
          {gapFindings.map((finding) => <FindingItem finding={finding} key={`gap-${finding.field}`} />)}
        </ul>
      ) : null}
      {failedGateFindings.length > 0 ? (
        <ul aria-label="Quality gate questions not met" className={styles.riskFindingList}>
          {failedGateFindings.map((finding) => <FindingItem finding={finding} key={`gate-${finding.field}`} />)}
        </ul>
      ) : null}
      {infoFindings.length > 0 ? (
        <>
          <p className={styles.fieldLabel}>Questions for you — Copilot asks you these in its chat when you fix the gaps:</p>
          <ul aria-label="Questions for you" className={styles.riskFindingList}>
            {infoFindings.map((finding) => <FindingItem finding={finding} key={`info-${finding.field}`} />)}
          </ul>
        </>
      ) : null}
      {recordFindings.length > 0 ? (
        <>
          <p className={styles.fieldLabel}>Fix in the change form — record fields Copilot cannot rewrite:</p>
          <ul aria-label="Fix in the change form" className={styles.riskFindingList}>
            {recordFindings.map((finding) => <FindingItem finding={finding} key={`record-${finding.field}`} />)}
          </ul>
        </>
      ) : null}
      {onFixGaps !== undefined || onCheckAgain !== undefined ? (
        <div className={styles.riskLoopActions}>
          {onFixGaps !== undefined && canFix ? (
            <button className={styles.primaryButton} onClick={onFixGaps} type="button">
              {infoFindings.length > 0
                ? `✦ Fix with Copilot — it will ask you ${pluralise(infoFindings.length, 'question', 'questions')}`
                : '✦ Fix these gaps with Copilot'}
            </button>
          ) : null}
          {onCheckAgain !== undefined ? (
            <button className={styles.secondaryButton} onClick={onCheckAgain} type="button">
              ↻ Check again
            </button>
          ) : null}
        </div>
      ) : null}
      <FoldedFindings findings={passedFindings} title="Passed" />
      <FoldedFindings findings={notApplicableFindings} title="Not applicable" />
      {review.unparsedLines.length > 0 ? (
        <p className={styles.riskCheckText}>{review.unparsedLines.join('\n')}</p>
      ) : null}
    </div>
  );
}
