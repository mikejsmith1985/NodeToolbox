// ExistingChgRiskCheck.tsx — Risk-checks an existing CHG and all its CTASKs in one pass, and fixes both (GH #395).
//
// The change builder's check → fix → check-again loop, run on a change that already exists: one prompt per
// round covers the change's text and every one of its tasks. Two CTASK rules hold — the task's CI is the
// change's, and an implementation task has a detailed backout plan. The CI rule is checked here with no AI at
// all and fixed with one click; backout plans are judged and rewritten by the assistant and then written to
// ServiceNow on request. Change-field fixes go into the Modify form and are saved with the change.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { JiraIssue } from '../../../types/jira.ts';
import { dropTextAroundCodeBlock, isAssistantQuestion, PASTED_QUESTION_MESSAGE } from '../chgFormula/assistantReplyText.ts';
import { fetchChangeJiraStories, findJiraKeysInChangeText } from '../chgFormula/changeJiraStories.ts';
import { describeTaskPeople, type ChgPromptContext } from '../chgFormula/chgPromptContext.ts';
import { buildChgGapFixPrompt, buildGapFixFollowUp, resolveFixableFields } from '../chgFormula/chgGapFixPrompt.ts';
import { buildChgRiskCheckPrompt, splitRiskCheckReply, type ChgTextFieldValues } from '../chgFormula/chgRiskCheckPrompt.ts';
import { fetchChangeAttachmentFileNames, fetchReviewedCtasks, saveCtaskFix } from '../chgFormula/ctaskReviewApi.ts';
import type { ReviewedCtask } from '../chgFormula/ctaskReviewRecord.ts';
import {
  buildCtaskCheckPart,
  buildCtaskFixPart,
  buildCtaskRecheckPart,
  parseCtaskBackoutReply,
} from '../chgFormula/ctaskReviewPrompt.ts';
import { checkCtaskRules, composeReviewWithRules, readCtaskFindingTarget } from '../chgFormula/ctaskReviewRules.ts';
import type { ChgTextFieldKey } from '../chgFormula/formulaCard.ts';
import {
  buildGapRecheckPrompt,
  countRecheckOutcome,
  isOpenFinding,
  isUnsettledFinding,
  mergeRecheckIntoReview,
} from '../chgFormula/gapFocus.ts';
import { parseRiskCheckReview, type RiskCheckFinding } from '../chgFormula/riskCheckReview.ts';
import { appendRoundReply, buildRiskCheckFollowUp, hasAnswerForItems, listFullCheckItems } from '../chgFormula/riskCheckTable.ts';
import { applyTeamStandards } from '../chgFormula/teamStandards.ts';
import { checkOutageRule, fetchChangeOutages, type ChangeOutage } from '../outage/changeOutageRecord.ts';
import { describeEstimatesForPrompt, readEstimatesFromText, rollUpEstimates, type DurationEstimates } from '../ctaskDurations.ts';
import { buildIssueDetailText, parseAiAssistChgResponse, useAiAssist } from '../hooks/useAiAssist.ts';
import type { SnowReference } from '../hooks/useCrgState.ts';
import { AiAssistPromptModal, type AiAssistPromptSession } from './AiAssistPromptModal.tsx';
import { RiskCheckReviewPanel } from './RiskCheckReviewPanel.tsx';
import styles from './CreateChgTab.module.css';

interface ExistingChgRiskCheckProps {
  changeSysId: string;
  /** The CI every task must match: the change's own. */
  changeConfigItem: SnowReference;
  /** The change's record facts; its task lines are filled in here from the tasks read. */
  promptContext: ChgPromptContext;
  fieldValues: ChgTextFieldValues;
  /** Production (PRD / PFIX) changes need an outage record; the rule is checked here, never by the assistant. */
  isProduction?: boolean;
  /** Writes rewritten change fields into the Modify form; returns how many were applied. */
  onApplyChangeFields: (fields: Partial<Record<ChgTextFieldKey, string>>) => number;
  /**
   * Draws a prompt round somewhere other than Toolbox's pop-up (the SNow Wizard keeps every round on the page). Omitted,
   * the pop-up is used — Toolbox is unchanged.
   */
  renderPromptSession?: (session: AiAssistPromptSession, onClose: () => void) => ReactNode;
  /** A rule outside the review that is still broken, said beside its verdict. */
  openRuleText?: string;
}

/** The review's open gaps, sorted by where each is fixed. */
interface OpenGaps {
  changeGaps: RiskCheckFinding[];
  backoutGaps: RiskCheckFinding[];
}

// Shown when a pasted review or re-check holds no answer Toolbox can read; the follow-up beside it asks for the table.
const UNREADABLE_REVIEW_MESSAGE = 'No answers could be read from the pasted reply — paste the follow-up below into the same Copilot chat.';
const PARTIAL_REVIEW_MESSAGE = 'Review captured, but some rows were left unanswered — paste the follow-up below into the same Copilot chat.';

// Shown when rewritten fields are pasted into a full check, which has no gaps to say which fields may be replaced.
const FIXES_IN_CHECK_MESSAGE = 'That reply rewrites the change instead of checking it, so nothing was used. Paste the reply to this check, or send the follow-up below.';

/** "1 task", "2 tasks". */
function pluralise(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** The open gaps an AI round can work on: change-field gaps and task backout gaps (CI gaps are fixed by button). */
function readOpenGaps(reviewText: string, isIncluded: (finding: RiskCheckFinding) => boolean = isOpenFinding): OpenGaps {
  const openFindings = parseRiskCheckReview(reviewText).findings.filter((finding) => isIncluded(finding));
  return {
    changeGaps: openFindings.filter((finding) => readCtaskFindingTarget(finding.field) === null),
    backoutGaps: openFindings.filter((finding) => readCtaskFindingTarget(finding.field)?.aspect === 'backoutPlan'),
  };
}

/**
 * The record facts with one line per task, so every round sees the tasks the change really has — and the Jira
 * stories the change names, so the check does not ask for what those stories already state.
 */
function withTaskLines(
  promptContext: ChgPromptContext,
  ctasks: readonly ReviewedCtask[],
  jiraStories: readonly JiraIssue[],
  attachmentFileNames: readonly string[],
): ChgPromptContext {
  return {
    ...promptContext,
    jiraSourceText: jiraStories.length > 0 ? buildIssueDetailText([...jiraStories]) : '',
    attachmentFileNames,
    changeTaskLines: ctasks.map((ctask) => describeTaskLine(ctask)),
    changeTaskInstructionLines: ctasks.map((ctask) => `${ctask.number}: ${ctask.description.trim()}`)
      .filter((_instructionLine, taskIndex) => ctasks[taskIndex].description.trim() !== ''),
    durationEstimates: readTaskDurationEstimates(ctasks),
  };
}

/** The change's durations: its tasks' estimates added up — what the duration card fields are settled from. */
function readTaskDurationEstimates(ctasks: readonly ReviewedCtask[]): DurationEstimates {
  return rollUpEstimates(ctasks.map((ctask) => readEstimatesFromText(ctask.description)));
}

/** One task as the prompt lists it: what it is, who does it, and its estimated minutes when it has them. */
function describeTaskLine(ctask: ReviewedCtask): string {
  const estimatesText = describeEstimatesForPrompt(readEstimatesFromText(ctask.description));
  return [
    `${ctask.number} — ${ctask.shortDescription} (${ctask.typeLabel || 'type not recorded'})`,
    describeTaskPeople(ctask.assignedTo.displayName, ctask.assignmentGroup.displayName),
    ...(estimatesText ? [estimatesText] : []),
  ].join(' — ');
}

/** Only the allowed change fields a reply rewrote, so a reply is never trusted with a field it was not shown. */
function pickChangeFields(replyText: string, allowedFieldKeys: readonly ChgTextFieldKey[]): Partial<Record<ChgTextFieldKey, string>> {
  const parsedFields = parseAiAssistChgResponse(replyText);
  return Object.fromEntries(allowedFieldKeys
    .filter((fieldKey) => Boolean(parsedFields[fieldKey]))
    .map((fieldKey) => [fieldKey, parsedFields[fieldKey] as string]));
}

/** What a fix did and the one next step, naming only what was really fixed. */
function describeAppliedFixes(changeFieldCount: number, backoutPlanCount: number): string {
  const fixedParts = [
    ...(changeFieldCount > 0 ? [pluralise(changeFieldCount, 'change field', 'change fields')] : []),
    ...(backoutPlanCount > 0 ? [pluralise(backoutPlanCount, 'CTASK backout plan', 'CTASK backout plans')] : []),
  ];
  return `Fixed ${fixedParts.join(' and ')}. Next: press Check again.`;
}

/** How many of a review's findings still need a fix. */
function countOpenFindings(reviewText: string): number {
  return parseRiskCheckReview(reviewText).findings.filter((finding) => isOpenFinding(finding)).length;
}

/** The task rules as a short list: what fails first, then a count of what passes. */
function CtaskRuleSummary({ ruleFindings }: { ruleFindings: RiskCheckFinding[] }) {
  const failingFindings = ruleFindings.filter((finding) => isOpenFinding(finding));
  return (
    <>
      {failingFindings.length > 0 ? (
        <ul className={styles.riskFindingList}>
          {failingFindings.map((finding) => (
            <li className={styles.riskFindingItem} key={finding.field}>
              <strong className={styles.riskFindingField}>{finding.field}</strong>
              <span className={styles.riskFindingDetail}>{finding.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className={styles.panelHint}>{`${ruleFindings.length - failingFindings.length} of ${ruleFindings.length} CTASK checks pass.`}</p>
    </>
  );
}

/** The backout plans a fix round produced, waiting to be written to their tasks. */
function PendingCtaskFixes({ pendingPlans, isWriting, onWrite }: {
  pendingPlans: ReadonlyMap<string, string>;
  isWriting: boolean;
  onWrite: () => void;
}) {
  if (pendingPlans.size === 0) {
    return null;
  }
  return (
    <div className={styles.environmentCard}>
      <h5 className={styles.panelSectionTitle}>CTASK fixes ready to write</h5>
      {[...pendingPlans.entries()].map(([ctaskNumber, backoutPlan]) => (
        <div key={ctaskNumber}>
          <strong className={styles.riskFindingField}>{`${ctaskNumber} · Backout plan`}</strong>
          <p className={styles.riskCheckText}>{backoutPlan}</p>
        </div>
      ))}
      <button className={styles.primaryButton} disabled={isWriting} onClick={onWrite} type="button">
        {isWriting ? 'Writing…' : `Write ${pluralise(pendingPlans.size, 'CTASK fix', 'CTASK fixes')} to ServiceNow`}
      </button>
    </div>
  );
}

/** Risk check, fix and re-check for an existing change together with every one of its CTASKs. */
export function ExistingChgRiskCheck({
  changeSysId,
  changeConfigItem,
  promptContext,
  fieldValues,
  onApplyChangeFields,
  isProduction = false,
  renderPromptSession,
  openRuleText,
}: ExistingChgRiskCheckProps) {
  const { isUnlocked } = useAiAssist();
  const [ctasks, setCtasks] = useState<ReviewedCtask[]>([]);
  const [attachmentFileNames, setAttachmentFileNames] = useState<string[]>([]);
  const [outages, setOutages] = useState<ChangeOutage[]>([]);
  // The stories read, with the keys they were read for — stories for keys the change no longer names are not used.
  const [loadedStories, setLoadedStories] = useState<{ storyKeysText: string; stories: JiraIssue[] }>({
    storyKeysText: '',
    stories: [],
  });
  const [reviewText, setReviewText] = useState<string | null>(null);
  const [isReviewOutOfDate, setIsReviewOutOfDate] = useState(false);
  const [pendingPlans, setPendingPlans] = useState<Map<string, string>>(new Map());
  const [promptSession, setPromptSession] = useState<AiAssistPromptSession | null>(null);
  const [isWriting, setIsWriting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Every rule Toolbox settles itself: the CTASK rules, and the outage record a Production change needs.
  const readRuleFindings = useCallback(
    (tasks: readonly ReviewedCtask[]) => [...checkCtaskRules(tasks, changeConfigItem), ...checkOutageRule(isProduction, outages)],
    [changeConfigItem, isProduction, outages],
  );
  const ruleFindings = useMemo(() => readRuleFindings(ctasks), [readRuleFindings, ctasks]);
  const misalignedTasks = ctasks.filter((ctask) =>
    ruleFindings.some((finding) => finding.status === 'GAP' && readCtaskFindingTarget(finding.field)?.ctaskNumber === ctask.number
      && readCtaskFindingTarget(finding.field)?.aspect === 'configItem'));

  // Reads the tasks fresh from ServiceNow and returns them, so a round can work on what is there right now.
  const reloadCtasks = useCallback(async (): Promise<ReviewedCtask[]> => {
    try {
      const freshTasks = await fetchReviewedCtasks(changeSysId);
      setCtasks(freshTasks);
      return freshTasks;
    } catch (loadError) {
      setErrorMessage(loadError instanceof Error ? loadError.message : 'Could not read the change tasks.');
      return [];
    }
  }, [changeSysId]);

  // The first read when the check opens; a change switched away from mid-read is not written into this one.
  useEffect(() => {
    let isStale = false;
    fetchReviewedCtasks(changeSysId)
      .then((loadedTasks) => {
        if (!isStale) setCtasks(loadedTasks);
      })
      .catch((loadError: unknown) => {
        if (!isStale) setErrorMessage(loadError instanceof Error ? loadError.message : 'Could not read the change tasks.');
      });
    return () => {
      isStale = true;
    };
  }, [changeSysId]);

  // The outage records linked to the change. A failed read leaves the list empty — the rule then asks for one.
  useEffect(() => {
    let isStale = false;
    fetchChangeOutages(changeSysId)
      .then((linkedOutages) => {
        if (!isStale) setOutages(linkedOutages);
      })
      .catch(() => undefined);
    return () => {
      isStale = true;
    };
  }, [changeSysId]);

  // The files on the change — the test evidence Release Management attached. A failed read only leaves them out.
  useEffect(() => {
    let isStale = false;
    fetchChangeAttachmentFileNames(changeSysId)
      .then((fileNames) => {
        if (!isStale) setAttachmentFileNames(fileNames);
      })
      .catch(() => undefined);
    return () => {
      isStale = true;
    };
  }, [changeSysId]);

  // The Jira keys the change's text names, as one string so the stories are read again only when the keys change.
  const storyKeysText = useMemo(() => findJiraKeysInChangeText(Object.values(fieldValues)).join(','), [fieldValues]);
  const jiraStories = useMemo(
    () => (loadedStories.storyKeysText === storyKeysText ? loadedStories.stories : []),
    [loadedStories, storyKeysText],
  );

  // Reads the named stories; a change switched away from mid-read is not written into this one.
  useEffect(() => {
    if (storyKeysText === '') {
      return undefined;
    }
    let isStale = false;
    void fetchChangeJiraStories(storyKeysText.split(',')).then((stories) => {
      if (!isStale) setLoadedStories({ storyKeysText, stories });
    });
    return () => {
      isStale = true;
    };
  }, [storyKeysText]);

  // Writes one fix per task, one at a time, and reports any that ServiceNow refused.
  const writeTaskFixes = useCallback(async (fixes: Array<{ ctask: ReviewedCtask; fix: Parameters<typeof saveCtaskFix>[1] }>) => {
    const failedNumbers: string[] = [];
    for (const { ctask, fix } of fixes) {
      try {
        await saveCtaskFix(ctask, fix);
      } catch {
        failedNumbers.push(ctask.number);
      }
    }
    setErrorMessage(failedNumbers.length > 0 ? `ServiceNow did not accept the fix for ${failedNumbers.join(', ')}.` : '');
    return failedNumbers;
  }, []);

  const handleSetConfigItems = useCallback(async () => {
    setIsWriting(true);
    await writeTaskFixes(misalignedTasks.map((ctask) => ({ ctask, fix: { configItemSysId: changeConfigItem.sysId } })));
    const freshTasks = await reloadCtasks();
    setReviewText((currentReview) => (currentReview === null
      ? null
      : composeReviewWithRules(currentReview, readRuleFindings(freshTasks))));
    setStatusMessage(`Set the CI on ${pluralise(misalignedTasks.length, 'task', 'tasks')} to ${changeConfigItem.displayName}.`);
    setIsWriting(false);
  }, [misalignedTasks, changeConfigItem, writeTaskFixes, reloadCtasks, readRuleFindings]);

  // Puts a reply's rewritten fields and backout plans in; null when it holds none that were asked for.
  const applyFixReply = useCallback((replyText: string, changeGaps: RiskCheckFinding[], askedNumbers: string[]): string | null => {
    const { backoutPlansByNumber, changeReplyText } = parseCtaskBackoutReply(replyText, askedNumbers);
    const changeFields = changeGaps.length > 0 ? pickChangeFields(changeReplyText, resolveFixableFields(changeGaps)) : {};
    const changeFieldCount = Object.keys(changeFields).length > 0 ? onApplyChangeFields(changeFields) : 0;
    if (changeFieldCount === 0 && backoutPlansByNumber.size === 0) {
      return null;
    }
    setPendingPlans((currentPlans) => new Map([...currentPlans, ...backoutPlansByNumber]));
    setIsReviewOutOfDate(true);
    return describeAppliedFixes(changeFieldCount, backoutPlansByNumber.size);
  }, [onApplyChangeFields]);

  // Folds a check answer into the review it re-judges and shows the result as the current review.
  const showRecheckedReview = useCallback((baseReview: string, recheckReply: string, tasks: readonly ReviewedCtask[]): string => {
    const recheckedReview = applyTeamStandards(
      composeReviewWithRules(mergeRecheckIntoReview(baseReview, recheckReply), readRuleFindings(tasks)),
      readTaskDurationEstimates(tasks),
      undefined,
      promptContext.changeOwnerLabel,
    );
    setReviewText(recheckedReview);
    setIsReviewOutOfDate(false);
    return recheckedReview;
  }, [readRuleFindings, promptContext.changeOwnerLabel]);

  const handleOpenRiskCheck = useCallback(async () => {
    // The tasks are read again as the prompt is built: a check opened before the first read finished, or just after a
    // task was added, said "Change tasks: (none)" and the reviewer then rejected plans that name real tasks (GH #499).
    // A failed read is reported and the tasks already read are used.
    let checkedTasks = ctasks;
    try {
      checkedTasks = await fetchReviewedCtasks(changeSysId);
      setCtasks(checkedTasks);
    } catch (loadError) {
      setErrorMessage(loadError instanceof Error ? loadError.message : 'Could not read the change tasks.');
    }
    const checkedRuleFindings = readRuleFindings(checkedTasks);
    const checkPart = buildCtaskCheckPart(checkedTasks);
    const askedItems = listFullCheckItems(checkPart?.tableItems);
    // Every reply in this round is kept, so a follow-up's answers for the rows left blank add to the first (GH #499).
    let roundReplies = '';
    setPromptSession({
      roundTitle: 'Check the change',
      instructions: 'Copy this prompt into Copilot to check the change AND every CTASK against the Release Manager\'s '
        + 'rules, then paste the reply below — one review covers them all.',
      promptText: buildChgRiskCheckPrompt(withTaskLines(promptContext, checkedTasks, jiraStories, attachmentFileNames), fieldValues, checkPart),
      applyButtonLabel: 'Use this review',
      applyReply: (replyText) => {
        const { reviewText: pastedReview, revisedFieldsText } = splitRiskCheckReply(dropTextAroundCodeBlock(replyText));
        if (!pastedReview && !revisedFieldsText) {
          return { statusMessage: 'The pasted review is empty.', wasApplied: false };
        }
        if (parseRiskCheckReview(pastedReview).findings.length === 0 && !revisedFieldsText) {
          const hasRewrittenFields = Object.keys(pickChangeFields(replyText, resolveFixableFields([]))).length > 0;
          return {
            statusMessage: hasRewrittenFields ? FIXES_IN_CHECK_MESSAGE : UNREADABLE_REVIEW_MESSAGE,
            wasApplied: false,
            followUpPrompt: buildRiskCheckFollowUp(replyText, askedItems),
          };
        }
        roundReplies = appendRoundReply(roundReplies, pastedReview);
        setReviewText(applyTeamStandards(composeReviewWithRules(roundReplies, checkedRuleFindings), readTaskDurationEstimates(checkedTasks), undefined, promptContext.changeOwnerLabel));
        const correctedCount = revisedFieldsText ? onApplyChangeFields(pickChangeFields(revisedFieldsText, resolveFixableFields([]))) : 0;
        setIsReviewOutOfDate(correctedCount > 0);
        const followUpPrompt = buildRiskCheckFollowUp(roundReplies, askedItems);
        return {
          statusMessage: followUpPrompt === '' ? 'Review captured — it is shown below the CTASK checks.' : PARTIAL_REVIEW_MESSAGE,
          wasApplied: true,
          followUpPrompt,
        };
      },
    });
  }, [promptContext, ctasks, changeSysId, readRuleFindings, jiraStories, attachmentFileNames, fieldValues, onApplyChangeFields]);

  const handleOpenFixRound = useCallback(() => {
    // The gaps, plus every question for the owner — the assistant asks those in its own chat, then writes them in.
    const { changeGaps, backoutGaps } = readOpenGaps(reviewText ?? '', (finding) => isOpenFinding(finding) || finding.status === 'INFO');
    if (changeGaps.length === 0 && backoutGaps.length === 0) {
      setStatusMessage('Only CI gaps are left — use the Set CI button.');
      return;
    }
    const askedNumbers = backoutGaps.map((gap) => readCtaskFindingTarget(gap.field)?.ctaskNumber ?? '');
    // A check answer pasted here is used as one: the rounds look alike, and it used to be refused without saying why.
    const reviewedItems = parseRiskCheckReview(reviewText ?? '').findings.map((finding) => finding.field);
    setPromptSession({
      roundTitle: 'Fix the gaps',
      instructions: 'Copy this prompt into Copilot. Answer any questions it asks in its chat, then paste only its final '
        + 'reply (the fields) below — change fields go into this form, CTASK backout plans are written on Check again.',
      promptText: buildChgGapFixPrompt(withTaskLines(promptContext, ctasks, jiraStories, attachmentFileNames), fieldValues, changeGaps,
        backoutGaps.length > 0 ? buildCtaskFixPart(ctasks, backoutGaps) : undefined),
      applyButtonLabel: 'Apply the fixes',
      applyReply: (replyText) => {
        const answerText = dropTextAroundCodeBlock(replyText);
        const appliedMessage = applyFixReply(answerText, changeGaps, askedNumbers);
        if (appliedMessage === null) {
          if (hasAnswerForItems(answerText, reviewedItems)) {
            const openCountBefore = countOpenFindings(reviewText ?? '');
            const openCountAfter = countOpenFindings(showRecheckedReview(reviewText ?? '', answerText, ctasks));
            return {
              statusMessage: `That was a check answer, so it was used as one: ${Math.max(openCountBefore - openCountAfter, 0)} closed, ${openCountAfter} still open.`,
              wasApplied: true,
            };
          }
          // The assistant's question is answered in its chat; a reply in some other shape gets the labelled form again.
          return isAssistantQuestion(replyText)
            ? { statusMessage: PASTED_QUESTION_MESSAGE, wasApplied: false }
            : {
              statusMessage: 'No fixes were recognised in the pasted reply.',
              wasApplied: false,
              followUpPrompt: buildGapFixFollowUp(changeGaps.length > 0 ? resolveFixableFields(changeGaps) : [], askedNumbers),
            };
        }
        return { statusMessage: appliedMessage, wasApplied: true };
      },
    });
  }, [reviewText, promptContext, ctasks, jiraStories, attachmentFileNames, fieldValues, applyFixReply, showRecheckedReview]);

  // Writes every staged backout plan, then reads the tasks back to prove each one stuck. A plan ServiceNow accepted
  // but did not keep (a read-only field) is named, rather than left to fail the next check without a reason.
  const writePendingPlans = useCallback(async (): Promise<ReviewedCtask[]> => {
    const fixes = [...pendingPlans.entries()]
      .map(([ctaskNumber, backoutPlan]) => ({ ctask: ctasks.find((ctask) => ctask.number === ctaskNumber), fix: { backoutPlan } }))
      .filter((entry): entry is { ctask: ReviewedCtask; fix: { backoutPlan: string } } => entry.ctask !== undefined);
    const failedNumbers = await writeTaskFixes(fixes);
    setPendingPlans((currentPlans) => new Map([...currentPlans].filter(([ctaskNumber]) => failedNumbers.includes(ctaskNumber))));
    const freshTasks = await reloadCtasks();
    const unkeptNumbers = fixes
      .map(({ ctask }) => ctask.number)
      .filter((ctaskNumber) => !failedNumbers.includes(ctaskNumber))
      .filter((ctaskNumber) => (freshTasks.find((freshTask) => freshTask.number === ctaskNumber)?.backoutPlan ?? '').trim() === '');
    if (unkeptNumbers.length > 0) {
      setErrorMessage(`ServiceNow did not keep the backout plan on ${unkeptNumbers.join(', ')} — the write was accepted but `
        + 'the field reads back empty. Check that field on the CTASK in ServiceNow.');
    }
    const keptCount = fixes.length - failedNumbers.length - unkeptNumbers.length;
    setStatusMessage(`Wrote ${pluralise(keptCount, 'CTASK fix', 'CTASK fixes')} to ServiceNow.`);
    // The task rules are re-judged from what ServiceNow now holds, so a fixed task's gap closes at once.
    setReviewText((currentReview) => (currentReview === null
      ? null
      : composeReviewWithRules(currentReview, readRuleFindings(freshTasks))));
    return freshTasks;
  }, [pendingPlans, ctasks, writeTaskFixes, reloadCtasks, readRuleFindings]);

  const handleWritePendingPlans = useCallback(async () => {
    setIsWriting(true);
    await writePendingPlans();
    setIsWriting(false);
  }, [writePendingPlans]);

  const handleCheckAgain = useCallback(async () => {
    // Staged backout plans are written first: re-checking what ServiceNow holds without them only finds the same gap.
    const freshTasks = pendingPlans.size > 0 ? await writePendingPlans() : await reloadCtasks();
    const freshRules = readRuleFindings(freshTasks);
    const baseReview = composeReviewWithRules(reviewText ?? '', freshRules);
    // Questions for the owner (INFO) and form fields (RECORD) are re-judged too, so an answered one can close.
    // A rule Toolbox settles itself (the outage record) is never asked: Copilot cannot answer it, so the round never closed.
    const settledFieldNames = new Set(freshRules.map((ruleFinding) => ruleFinding.field));
    const { changeGaps, backoutGaps } = readOpenGaps(baseReview, (finding) => isUnsettledFinding(finding)
      && (readCtaskFindingTarget(finding.field) !== null || !settledFieldNames.has(finding.field)));
    if (changeGaps.length === 0 && backoutGaps.length === 0) {
      setReviewText(baseReview);
      setIsReviewOutOfDate(false);
      setStatusMessage('Re-checked the CTASK rules — nothing is left for Copilot to judge.');
      return;
    }
    const askedItems = [...changeGaps, ...backoutGaps].map((finding) => finding.field);
    const askedNumbers = backoutGaps.map((gap) => readCtaskFindingTarget(gap.field)?.ctaskNumber ?? '');
    let roundReplies = '';
    setPromptSession({
      roundTitle: 'Check again',
      instructions: 'Copy this prompt into Copilot to re-check just the open gaps, then paste the reply below.',
      promptText: buildGapRecheckPrompt(withTaskLines(promptContext, freshTasks, jiraStories, attachmentFileNames), fieldValues, changeGaps,
        backoutGaps.length > 0 ? buildCtaskRecheckPart(freshTasks, backoutGaps) : undefined),
      applyButtonLabel: 'Use this re-check',
      applyReply: (replyText) => {
        const answerText = dropTextAroundCodeBlock(replyText);
        // Rewritten fields pasted here are put in, and the review then waits for its re-check — never refused.
        const appliedMessage = hasAnswerForItems(answerText, askedItems) ? null : applyFixReply(answerText, changeGaps, askedNumbers);
        if (appliedMessage !== null) {
          return { statusMessage: `Those were fixes, so they were put in. ${appliedMessage}`, wasApplied: true };
        }
        if (parseRiskCheckReview(answerText).findings.length === 0) {
          return { statusMessage: UNREADABLE_REVIEW_MESSAGE, wasApplied: false, followUpPrompt: buildRiskCheckFollowUp(replyText, askedItems) };
        }
        roundReplies = appendRoundReply(roundReplies, answerText);
        const { closedCount, stillOpenCount } = countRecheckOutcome(roundReplies);
        showRecheckedReview(baseReview, roundReplies, freshTasks);
        return {
          statusMessage: `Re-checked: ${closedCount} closed, ${stillOpenCount} still open.`,
          wasApplied: true,
          followUpPrompt: buildRiskCheckFollowUp(roundReplies, askedItems),
        };
      },
    });
  }, [pendingPlans, writePendingPlans, reloadCtasks, readRuleFindings, reviewText, promptContext, jiraStories, attachmentFileNames, fieldValues, applyFixReply, showRecheckedReview]);

  // A round drawn on the page is the one thing to do; its card closes it, so no other step is offered beside it.
  const isRoundOnPage = promptSession !== null && renderPromptSession !== undefined;

  return (
    <section className={styles.section}>
      <div className={styles.clonePanel}>
        <h4 className={styles.panelSectionTitle}>Risk check — this change and its CTASKs</h4>
        <p className={styles.panelHint}>
          {`Every CTASK must be on the change's CI${changeConfigItem.displayName ? ` (${changeConfigItem.displayName})` : ''}, `
            + 'and every implementation CTASK needs a detailed backout plan.'}
        </p>
        {jiraStories.length > 0 ? (
          <p className={styles.panelHint}>
            {`Read ${pluralise(jiraStories.length, 'Jira story', 'Jira stories')} named in the change: `
              + `${jiraStories.map((story) => story.key).join(', ')} — the risk check is given them in full.`}
          </p>
        ) : null}
        <CtaskRuleSummary ruleFindings={ruleFindings} />
        <div className={styles.buttonRow}>
          {misalignedTasks.length > 0 && changeConfigItem.sysId ? (
            <button className={styles.primaryButton} disabled={isWriting} onClick={() => void handleSetConfigItems()} type="button">
              {`Set CI to ${changeConfigItem.displayName} on ${pluralise(misalignedTasks.length, 'task', 'tasks')}`}
            </button>
          ) : null}
          {isUnlocked && !isRoundOnPage ? (
            <button className={reviewText === null ? styles.primaryButton : styles.secondaryButton} disabled={isWriting} onClick={() => { void handleOpenRiskCheck(); }} type="button">
              {reviewText === null ? 'Risk check CHG + CTASKs with Copilot' : 'Start over: check everything again'}
            </button>
          ) : null}
          <button className={styles.secondaryButton} disabled={isWriting} onClick={() => void reloadCtasks()} type="button">
            ↻ Reload CTASKs
          </button>
        </div>
        <PendingCtaskFixes isWriting={isWriting} onWrite={() => void handleWritePendingPlans()} pendingPlans={pendingPlans} />
        {reviewText !== null ? (
          <RiskCheckReviewPanel
            fieldValues={fieldValues}
            isOutOfDate={isReviewOutOfDate}
            onCheckAgain={isUnlocked && !isRoundOnPage ? () => void handleCheckAgain() : undefined}
            onFixGaps={isUnlocked && !isRoundOnPage ? handleOpenFixRound : undefined}
            openRuleText={openRuleText}
            reviewText={reviewText}
          />
        ) : null}
        {errorMessage ? <p className={styles.errorText} role="alert">{errorMessage}</p> : null}
        {statusMessage ? <p className={styles.successText}>{statusMessage}</p> : null}
      </div>
      {promptSession !== null && renderPromptSession ? renderPromptSession(promptSession, () => setPromptSession(null)) : null}
      {promptSession !== null && !renderPromptSession ? (
        <AiAssistPromptModal key={promptSession.promptText} onClose={() => setPromptSession(null)} session={promptSession} />
      ) : null}
    </section>
  );
}
