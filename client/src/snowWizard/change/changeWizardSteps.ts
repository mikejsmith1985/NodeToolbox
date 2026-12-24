// changeWizardSteps.ts — The change wizard's steps, the rule for when each is done, and where a resumed job lands (pure).
//
// The step a job is on is DERIVED from its entries, never trusted from storage (contracts/wizard-shell.md "Resume"):
// a resumed job can never sit on a step whose prerequisites are missing. Each step's own data checks arrive here as
// plain lists of gaps, so this module needs no ServiceNow or React and is unit-tested on its own.

import type { GuidedFlowPhase, GuidedFlowStep } from '../../components/GuidedFlow/GuidedFlowShell.tsx';
import { TITLE_DETAIL_LABEL } from './changeDraft.ts';

/** Whether the job raises new changes or edits one that exists. */
export type ChangeWizardMode = 'create' | 'modify';

/** Every step the change wizard can show (contracts/change-wizard.md). */
export type ChangeWizardStepId =
  | 'whichChange' | 'scope' | 'aiDraft' | 'details' | 'planning' | 'environments'
  | 'tasks' | 'checkPicks' | 'createChanges' | 'checks' | 'paperwork' | 'finish';

/** Whether the approval email and change plan PDF are needed, and if not, why not. */
export interface PaperworkNeed {
  isNeeded: boolean;
  reason: string;
}

/** Everything the done-when rules read — each step's gaps already worked out by the caller. */
export interface ChangeWizardProgress {
  mode: ChangeWizardMode;
  isChangeLoaded: boolean;
  selectedIssueCount: number;
  detailsGaps: string[];
  planningGaps: string[];
  environmentProblems: string[];
  /** What the task cards still need: a short description, or (new change) an environment. */
  taskProblems: string[];
  /** Steps the user has moved past with Next or Skip. */
  reviewedStepIds: ChangeWizardStepId[];
  isChecksSatisfied: boolean;
  /** A Copilot Risk Check review has been used on this job's change (owner: needed on every change). */
  isRiskCheckDone: boolean;
  paperworkNeed: PaperworkNeed;
  isPaperworkDone: boolean;
  /** A new change: every environment switched on already has its change in ServiceNow. */
  areChangesCreated?: boolean;
  /** A new change that began from a template or a copied change, so its picks are already filled in (B2). */
  isStartedFromPicks?: boolean;
  /** The main planning answers still unpicked, in plain words. */
  planningAnswerGaps?: string[];
  /** How many task cards the change has. */
  taskCount?: number;
}

/** Whether Next may be pressed, why not, and whether the step counts as done. */
export interface StepCompletion {
  canGoNext: boolean;
  isDone: boolean;
  blockedReason?: string;
}

// Toolbox's own order, guided (owner's decision): every pick, then AI Assist writes the change, then the change is
// CREATED in ServiceNow with its CTASKs and the test-evidence zip, then Toolbox's Risk Check and the final checks run
// on the real ticket, each fix saved to it as it is made, and the last step says what is done. Evidence is simply every file on the chosen Jira issues.
const CREATE_STEP_IDS: readonly ChangeWizardStepId[] = [
  'scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'createChanges', 'checks', 'paperwork', 'finish',
];
const MODIFY_STEP_IDS: readonly ChangeWizardStepId[] = [
  'whichChange', 'scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'checks', 'paperwork', 'finish',
];

// The steps as three stages, so eleven chips read as "where am I" at a glance.
const CREATE_PHASES: readonly GuidedFlowPhase[] = [
  { label: '① Pick', stepIds: ['scope', 'details', 'planning', 'environments', 'tasks', 'checkPicks'] },
  { label: '② Copilot writes it', stepIds: ['aiDraft'] },
  { label: '③ Create in ServiceNow', stepIds: ['createChanges'] },
  { label: '④ Check & finish', stepIds: ['checks', 'paperwork', 'finish'] },
];
const MODIFY_PHASES: readonly GuidedFlowPhase[] = [
  { label: '① Load & pick', stepIds: ['whichChange', 'scope', 'details', 'planning', 'environments', 'tasks'] },
  { label: '② Write & risk check', stepIds: ['aiDraft', 'checks', 'paperwork'] },
  { label: '③ Save', stepIds: ['finish'] },
];

/** The stages of one mode, for the steps strip. */
export function listChangeWizardPhases(mode: ChangeWizardMode): GuidedFlowPhase[] {
  return (mode === 'modify' ? MODIFY_PHASES : CREATE_PHASES).map((phase) => ({ ...phase, stepIds: [...phase.stepIds] }));
}

/** The plain verb phrase each step is headed with. */
export const CHANGE_WIZARD_STEP_TITLES: Readonly<Record<ChangeWizardStepId, string>> = {
  whichChange: 'Which change?',
  scope: 'What\'s in this change?',
  aiDraft: 'Copilot writes it',
  details: 'Tell us about the change',
  planning: 'How will it go?',
  environments: 'Where and when?',
  tasks: 'Build the tasks',
  checkPicks: 'Check your picks',
  createChanges: 'Create in ServiceNow',
  checks: 'Risk check & final checks',
  paperwork: 'Production paperwork',
  // A new change's fixes are saved as they are made (owner, Dec 12), so its last step is a summary, not a save.
  finish: 'All done',
};
const MODIFY_FINISH_TITLE = 'Save the change';

/** The steps of one mode, in order, before the express lane is known. */
export function listChangeWizardStepIds(mode: ChangeWizardMode): ChangeWizardStepId[] {
  return [...(mode === 'modify' ? MODIFY_STEP_IDS : CREATE_STEP_IDS)];
}

/**
 * The template express lane (B2): people almost always start from a template (owner), and then the details, the
 * planning answers and the tasks are already picked. Such a change only asks for its Jira issues and its windows, then
 * shows every pick on one "Check your picks" screen instead of a screen each. It holds only while those picks stay
 * complete; once one goes missing the job falls back to the full walk.
 */
export function isExpressLane(progress: ChangeWizardProgress): boolean {
  if (progress.mode !== 'create' || !progress.isStartedFromPicks) return false;
  // The title is written from the Jira issues when Next is pressed on Scope, so it never keeps a change off the lane.
  const detailsGapsAfterScope = progress.detailsGaps.filter((gap) => gap !== TITLE_DETAIL_LABEL);
  return detailsGapsAfterScope.length === 0 && (progress.planningAnswerGaps ?? []).length === 0 && (progress.taskCount ?? 0) > 0;
}

/** The steps of this job, in order: the mode's steps, plus "Check your picks" on the express lane. */
export function listJobStepIds(progress: ChangeWizardProgress): ChangeWizardStepId[] {
  const stepIds = listChangeWizardStepIds(progress.mode);
  if (!isExpressLane(progress)) return stepIds;
  stepIds.splice(stepIds.indexOf('tasks') + 1, 0, 'checkPicks');
  return stepIds;
}

/** The steps the express lane shows on "Check your picks" instead of on their own screens. */
const EXPRESS_SUMMARISED_STEP_IDS: readonly ChangeWizardStepId[] = ['details', 'planning', 'tasks'];

/** The heading of one step in one mode. */
export function readStepTitle(stepId: ChangeWizardStepId, mode: ChangeWizardMode): string {
  return stepId === 'finish' && mode === 'modify' ? MODIFY_FINISH_TITLE : CHANGE_WIZARD_STEP_TITLES[stepId];
}

/** Why Next waits on the checks step until the Risk Check has been run. */
export const RISK_CHECK_NEEDED_REASON = 'Run the Copilot Risk Check first.';

/** A gate that blocks Next on its first listed problem. */
function gateOnProblems(problems: readonly string[], prefix = ''): Pick<StepCompletion, 'canGoNext' | 'blockedReason'> {
  if (problems.length === 0) return { canGoNext: true };
  return { canGoNext: false, blockedReason: prefix ? `${prefix}${problems.join(', ')}.` : problems[0] };
}

/** Whether Next is allowed on a step, from the step's own data. */
function evaluateStepGate(stepId: ChangeWizardStepId, progress: ChangeWizardProgress): Pick<StepCompletion, 'canGoNext' | 'blockedReason'> {
  switch (stepId) {
    case 'whichChange':
      return progress.isChangeLoaded ? { canGoNext: true } : { canGoNext: false, blockedReason: 'Look up the change first.' };
    case 'scope':
      return progress.mode === 'modify' || progress.selectedIssueCount > 0
        ? { canGoNext: true } : { canGoNext: false, blockedReason: 'Choose at least one Jira issue for this change.' };
    case 'details': return gateOnProblems(progress.detailsGaps, 'Still needed: ');
    // The plans may be left blank on "How will it go?" — the AI writes them two steps later, and that step holds Next.
    case 'aiDraft': return gateOnProblems(progress.planningGaps, 'Still needed: ');
    case 'environments': return gateOnProblems(progress.environmentProblems);
    case 'tasks': return gateOnProblems(progress.taskProblems);
    case 'createChanges':
      return progress.areChangesCreated ? { canGoNext: true } : { canGoNext: false, blockedReason: 'Create the changes in ServiceNow first.' };
    // The Risk Check is what makes sure the ticket is ready to submit (owner, Dec 12), so it is needed before anything
    // else here — and the "go on anyway" tick covers only the final checks, never the Risk Check.
    case 'checks':
      if (!progress.isRiskCheckDone) return { canGoNext: false, blockedReason: RISK_CHECK_NEEDED_REASON };
      return progress.isChecksSatisfied ? { canGoNext: true }
        : { canGoNext: false, blockedReason: 'Fix the items above, or tick that you understand and want to go on anyway.' };
    case 'paperwork':
      return !progress.paperworkNeed.isNeeded || progress.isPaperworkDone ? { canGoNext: true }
        : { canGoNext: false, blockedReason: 'Copy the approval email or open the change plan, or choose to do it later.' };
    default:
      return { canGoNext: true };
  }
}

/**
 * The steps with nothing to do on them for this job (Q2): the user is never made to land on a screen that only says
 * "Nothing to do here". Today that is Production paperwork when no approval is needed. Each is passed by automatically,
 * and its chip says "Not needed".
 */
export function listSkippedStepIds(progress: ChangeWizardProgress): ChangeWizardStepId[] {
  return progress.paperworkNeed.isNeeded ? [] : ['paperwork'];
}

/**
 * True for a step the walk passes by on its own, so it counts as done without being visited: a step with nothing to do,
 * or (express lane) a step whose picks are already complete and shown on "Check your picks". A summarised step whose
 * own check fails stays on the walk, so nothing is ever passed by half done.
 */
function isStepPassedBy(stepId: ChangeWizardStepId, progress: ChangeWizardProgress): boolean {
  if (listSkippedStepIds(progress).includes(stepId)) return true;
  if (!EXPRESS_SUMMARISED_STEP_IDS.includes(stepId) || !isExpressLane(progress)) return false;
  // The lane itself needs the details and answers complete; the task cards must also pass their own check (a short
  // description and a change to go on). Timings are asked for later, on "Copilot writes it".
  return stepId !== 'tasks' || evaluateStepGate('tasks', progress).canGoNext;
}

/** Whether a step lets the user go on, and whether it counts as done (allowed AND already passed once, or passed by). */
export function evaluateStepCompletion(stepId: ChangeWizardStepId, progress: ChangeWizardProgress): StepCompletion {
  const gate = evaluateStepGate(stepId, progress);
  const isDone = stepId !== 'finish' && gate.canGoNext && (progress.reviewedStepIds.includes(stepId) || isStepPassedBy(stepId, progress));
  return gate.blockedReason === undefined ? { canGoNext: gate.canGoNext, isDone } : { ...gate, isDone };
}

/** The steps Next and Back actually stop on, in order: every step of the job except the ones passed by. */
export function listWalkStepIds(progress: ChangeWizardProgress): ChangeWizardStepId[] {
  return listJobStepIds(progress).filter((stepId) => !isStepPassedBy(stepId, progress));
}

/**
 * The step Next leads to from `currentStepId`: the next step of the walk after it. Works from a passed-by step too (one
 * opened by its chip), by its place in the full list.
 */
export function readNextStepId(currentStepId: ChangeWizardStepId, progress: ChangeWizardProgress): ChangeWizardStepId {
  const stepIds = listJobStepIds(progress);
  const walkStepIds = listWalkStepIds(progress);
  const currentIndex = stepIds.indexOf(currentStepId);
  return walkStepIds.find((stepId) => stepIds.indexOf(stepId) > currentIndex) ?? 'finish';
}

/** The step Back leads to from `currentStepId`: the walk's step before it, or the first step. */
export function readPreviousStepId(currentStepId: ChangeWizardStepId, progress: ChangeWizardProgress): ChangeWizardStepId {
  const stepIds = listJobStepIds(progress);
  const walkStepIds = listWalkStepIds(progress);
  const currentIndex = stepIds.indexOf(currentStepId);
  return [...walkStepIds].reverse().find((stepId) => stepIds.indexOf(stepId) < currentIndex) ?? walkStepIds[0];
}

/** The first step that is not done — where a job should be when nothing else is known. */
export function deriveChangeWizardStep(progress: ChangeWizardProgress): ChangeWizardStepId {
  const stepIds = listJobStepIds(progress);
  return stepIds.find((stepId) => !evaluateStepCompletion(stepId, progress).isDone) ?? 'finish';
}

/**
 * Where a resumed job lands: the step it was on, unless an earlier step is no longer done — or the step it was on is
 * no longer part of this job (a step that is now passed by, or one this job no longer has).
 */
export function resolveResumeStep(recordedStepId: string, progress: ChangeWizardProgress): ChangeWizardStepId {
  const stepIds = listJobStepIds(progress);
  const derivedStepId = deriveChangeWizardStep(progress);
  const recordedIndex = stepIds.indexOf(recordedStepId as ChangeWizardStepId);
  if (recordedIndex === -1 || listSkippedStepIds(progress).includes(stepIds[recordedIndex])) return derivedStepId;
  return recordedIndex <= stepIds.indexOf(derivedStepId) ? stepIds[recordedIndex] : derivedStepId;
}

/**
 * Whether Production paperwork is needed: a Production environment while the restricted change period rules apply
 * (research R-010 — the same rule switch Toolbox's RCP checklist reads). Otherwise the step says why it is skipped.
 */
export function readPaperworkNeed(input: { hasProduction: boolean; isRcpActive: boolean; isApprovalNeeded?: boolean }): PaperworkNeed {
  if (!input.hasProduction) {
    return { isNeeded: false, reason: 'No Production environment is in this change, so no approval email or change plan PDF is needed.' };
  }
  if (!input.isRcpActive) {
    return { isNeeded: false, reason: 'The restricted change period rules are not in force, so no extra approval is needed.' };
  }
  if (input.isApprovalNeeded === false) {
    return { isNeeded: false, reason: 'The Director approval rule is switched off in Settings, so no approval email is needed.' };
  }
  return { isNeeded: true, reason: 'This Production change falls in the restricted change period, so a Director must approve it.' };
}

/** The steps as the shared shell draws them: done, current, still to do, or not needed (with the reason). */
export function buildShellSteps(mode: ChangeWizardMode, currentStepId: ChangeWizardStepId, progress: ChangeWizardProgress): GuidedFlowStep[] {
  const skippedStepIds = listSkippedStepIds(progress);
  return listJobStepIds(progress).map((stepId) => {
    const title = readStepTitle(stepId, mode);
    if (stepId !== currentStepId && skippedStepIds.includes(stepId)) return { id: stepId, title, state: 'skipped', skipReason: progress.paperworkNeed.reason };
    const isDone = evaluateStepCompletion(stepId, progress).isDone;
    const stepState = stepId === currentStepId ? 'current' : isDone ? 'done' : 'todo';
    return { id: stepId, title, state: stepState };
  });
}
