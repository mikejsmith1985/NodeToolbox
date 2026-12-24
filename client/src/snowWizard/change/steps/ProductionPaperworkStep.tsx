// ProductionPaperworkStep.tsx — the "Production paperwork" step: the Director's approval email and the change plan PDF, only when needed.
//
// Framework-first: the email is Toolbox's RCP approval template and prompt (rcpApprovalEmail), the plan page is
// Toolbox's print-ready change plan (changePlanDocument) — saved through the browser's own "Save as PDF". When the
// change is not for Production, or the restricted change period rules are not in force, the step says why it is skipped.
// The ready-made template email comes first (owner, Dec 12): a new change needs only two Copilot rounds, so polishing
// the email with Copilot is folded away as optional.

import { useEffect, useId, useMemo, useState } from 'react';

import { buildChangePlanDocumentHtml, openChangePlanForPrinting } from '../../../views/SnowHub/rcp/changePlanDocument.ts';
import {
  buildRcpApprovalEmailPrompt,
  buildRcpApprovalEmailTemplate,
  isRcpEmailQuestionReply,
  readRcpEmailReply,
  readRcpProcessOwnerName,
} from '../../../views/SnowHub/rcp/rcpApprovalEmail.ts';
import { fetchCiOwnership, type CiOwnership } from '../../../views/SnowHub/rcp/rcpChangeFacts.ts';
import { readCentralTodayIso, type RcpCheckStatus } from '../../../views/SnowHub/rcp/rcpRules.ts';
import CopyButton from '../../shell/CopyButton.tsx';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import type { PaperworkNeed } from '../changeWizardSteps.ts';
import styles from '../ChangeWizard.module.css';
import { buildDraftChangePlan, evaluateDraftRcp, readProductionConfigItemSysId } from '../draftChangePlan.ts';
import PromptRound from '../PromptRound.tsx';

/** Paperwork also needs to know whether it applies. */
export interface ProductionPaperworkStepProps extends ChangeStepProps {
  paperworkNeed: PaperworkNeed;
}

const RULE_STATUS_WORDS: Readonly<Record<RcpCheckStatus, string>> = { pass: 'Met', fail: 'Not met', check: 'Check once created' };
const POPUP_BLOCKED_MESSAGE = 'The new window was blocked. Allow pop-ups for ServiceNow and try again.';
const PRINT_HINT = 'In the print window choose "Save as PDF", then attach the file to the approval email.';
const QUESTION_PASTED_TEXT = 'That is Copilot\'s question — answer it in its chat, then paste its finished email here.';
const GENERATED_ON_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago' };

/** The email, ready to copy: the template's, or Copilot's polished one once it is read. Copying it counts as done. */
function FinishedEmail({ emailText, isPolished, onCopied }: { emailText: string; isPolished: boolean; onCopied: () => void }) {
  const emailFieldId = useId();
  return (
    <div className={styles.card}>
      <label className={styles.fieldLabel} htmlFor={emailFieldId}>{isPolished ? 'Your approval email (polished by Copilot)' : 'Your approval email'}</label>
      <p className={styles.hint}>Ready to send. Copy it into a new email to the CI owner&apos;s director or manager, not to the CI owner.</p>
      <textarea id={emailFieldId} className={styles.textArea} readOnly value={emailText} />
      <div className={styles.buttonRow}><CopyButton text={emailText} label="Copy the email" fallbackTargetId={emailFieldId} onCopied={onCopied} /></div>
    </div>
  );
}

/** Opens the change plan for "Save as PDF", saying plainly when the browser blocked it. */
function ChangePlanButton({ crg, session, onOpened }: Pick<ChangeStepProps, 'crg' | 'session'> & { onOpened: () => void }) {
  const [statusText, setStatusText] = useState('');
  function openPlan() {
    const generatedOnLabel = `${new Intl.DateTimeFormat('en-US', GENERATED_ON_FORMAT).format(new Date())} CT`;
    const planHtml = buildChangePlanDocumentHtml(buildDraftChangePlan(crg.state, session.modify?.changeNumber ?? ''), generatedOnLabel);
    const wasOpened = openChangePlanForPrinting(planHtml);
    setStatusText(wasOpened ? PRINT_HINT : POPUP_BLOCKED_MESSAGE);
    if (wasOpened) onOpened();
  }
  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>The change plan PDF</h3>
      <div className={styles.buttonRow}><button type="button" className={styles.secondaryButton} onClick={openPlan}>Open the change plan to save as PDF</button></div>
      {statusText ? <p className={styles.hint} role="status">{statusText}</p> : null}
    </div>
  );
}

/** The CI's owner and the owner's manager, read from ServiceNow; null until read, or when the read is for another CI. */
function useCiOwnership(configItemSysId: string): CiOwnership | null {
  const [readAnswer, setReadAnswer] = useState<{ configItemSysId: string; ownership: CiOwnership } | null>(null);
  useEffect(() => {
    if (configItemSysId === '') return undefined;
    let isCurrent = true;
    void fetchCiOwnership(configItemSysId).then((ownership) => { if (isCurrent) setReadAnswer({ configItemSysId, ownership }); });
    return () => { isCurrent = false; };
  }, [configItemSysId]);
  return readAnswer?.configItemSysId === configItemSysId ? readAnswer.ownership : null;
}

/** The Production paperwork step: the approval email and change plan, or why they are not needed. */
export default function ProductionPaperworkStep({ crg, session, updateSession, paperworkNeed }: ProductionPaperworkStepProps) {
  const [emailText, setEmailText] = useState('');
  const evaluation = useMemo(() => evaluateDraftRcp(crg.state, readCentralTodayIso()), [crg.state]);
  const ciOwnership = useCiOwnership(paperworkNeed.isNeeded ? readProductionConfigItemSysId(crg.state) : '');
  if (!paperworkNeed.isNeeded || evaluation === null) {
    return <p className={styles.successText}>{`Nothing to do here. ${paperworkNeed.reason}`}</p>;
  }
  const emailContext = {
    ...evaluation.emailContext,
    changeNumber: session.modify?.changeNumber ?? '',
    ciOwnerName: ciOwnership?.owner?.displayName ?? '',
    directorName: ciOwnership?.ownerManager?.displayName ?? '',
  };
  const processOwnerName = readRcpProcessOwnerName();
  const markDone = () => updateSession({ isPaperworkDone: true });
  return (
    <div>
      <p className={styles.stepIntro}>{paperworkNeed.reason} Send the approval email, with the change plan attached, to the CI owner&apos;s director or manager.</p>
      <ul className={styles.itemList} aria-label="Restricted change period rules">
        {evaluation.results.map((result) => <li key={result.ruleId} className={styles.hint}>{`${RULE_STATUS_WORDS[result.status]} — ${result.title}: ${result.detail}`}</li>)}
      </ul>
      <FinishedEmail emailText={emailText || buildRcpApprovalEmailTemplate(emailContext, processOwnerName)} isPolished={emailText !== ''} onCopied={markDone} />
      <details className={styles.moreOptions}>
        <summary>Polish this email with Copilot (optional)</summary>
        <PromptRound promptText={buildRcpApprovalEmailPrompt(emailContext, processOwnerName)} readButtonLabel="Read the email" onReadReply={(replyText) => {
          // The assistant's question is answered in its own chat — it must never become the email (GH #499).
          if (isRcpEmailQuestionReply(replyText)) return QUESTION_PASTED_TEXT;
          const readEmail = readRcpEmailReply(replyText).emailText;
          // A reply with no email keeps the email already shown rather than blanking it.
          if (readEmail !== '') { setEmailText(readEmail); markDone(); }
          return readEmail !== '' ? 'Your polished email is ready above.' : 'That reply held no email. Paste the whole reply.';
        }} />
      </details>
      <ChangePlanButton crg={crg} session={session} onOpened={markDone} />
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} onClick={markDone}>I&apos;ll do this later</button>
      </div>
    </div>
  );
}
