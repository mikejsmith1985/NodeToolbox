// ChangeWizard.tsx — The "Make or change a change" job: choose a new change or an existing one, then walk one step per screen to Create or Save.
//
// Everything about the change itself runs through Toolbox's own useCrgState (contracts/change-wizard.md), under this
// job's own draft slot; this file only orders the steps, gates Next, and wires each step to the draft and session.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import GuidedFlowShell, { type GuidedFlowStep } from '../../components/GuidedFlow/GuidedFlowShell.tsx';
import { isReady, type ReadinessItem } from '../../views/SnowHub/guided/changeReadiness.ts';
import { useCrgState } from '../../views/SnowHub/hooks/useCrgState.ts';
import { useSnowChoiceOptions } from '../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import { readRcpRulesEnabled } from '../../views/SnowHub/rcp/rcpApprovalEmail.ts';
import { isRcpPeriodActive, readCentralTodayIso } from '../../views/SnowHub/rcp/rcpRules.ts';
import type { ChangeEntry, WizardJobProps } from '../shell/wizardJobProps.ts';
import { useWizardJobStore, type WizardJob, type WizardJobKind } from '../shell/wizardJobStore.ts';
import { describeAge } from '../shell/describeAge.ts';
import {
  DRAFT_ENVIRONMENTS, buildEnvironmentValueByKey, hasProductionEnvironment, readDetailsGaps, readEnabledPlanEnvironments,
  readEnvironmentProblems, readPlanningGaps, type CrgDraftState, type CrgHook,
} from './changeDraft.ts';
import {
  buildChangeStorageKey, createChangeWizardSession, hasRunRiskCheck, markStepReviewed, useChangeWizardSessionStore,
  type ChangeStepProps, type ChangeWizardSession, type StepMoveOptions,
} from './changeWizardSession.ts';
import {
  buildShellSteps, deriveChangeWizardStep, evaluateStepCompletion, listChangeWizardPhases, listJobStepIds, readNextStepId, readPaperworkNeed,
  readPreviousStepId, readStepTitle, resolveResumeStep, type ChangeWizardMode, type ChangeWizardProgress, type ChangeWizardStepId, type PaperworkNeed,
} from './changeWizardSteps.ts';
import { useCreatedTaskNumbers } from './useCreatedTaskNumbers.ts';
import { readPlanningAnswerGaps } from './checkPicksSummary.ts';
import { buildCtaskEnvironmentPlan, listTaskLabelsByEnvironment, type CtaskEnvironmentPlan, type PlanEnvironmentKey } from './ctaskEnvironmentPlan.ts';
import type { JiraEvidenceAttachment } from './jiraEvidence.ts';
import { useDefaultJiraEvidenceTicks, useJiraEvidenceChoiceStore, useTickedJiraEvidence } from './jiraEvidenceChoiceStore.ts';
import { listEditedSteps, readStepValues } from './modifyDiff.ts';
import StartingPointNotice from './StartingPointNotice.tsx';
import StartOverControl from './StartOverControl.tsx';
import AiDraftStep from './steps/AiDraftStep.tsx';
import WritingEditor from './WritingEditor.tsx';
import CheckPicksStep from './steps/CheckPicksStep.tsx';
import ChecksStep from './steps/ChecksStep.tsx';
import ChooseModeStep from './steps/ChooseModeStep.tsx';
import CreateNowStep from './steps/CreateNowStep.tsx';
import CreateResultStep from './steps/CreateResultStep.tsx';
import DetailsStep from './steps/DetailsStep.tsx';
import EnvironmentsStep from './steps/EnvironmentsStep.tsx';
import PlanningStep from './steps/PlanningStep.tsx';
import ProductionPaperworkStep from './steps/ProductionPaperworkStep.tsx';
import ScopeStep from './steps/ScopeStep.tsx';
import TasksStep from './steps/TasksStep.tsx';
import WhichChangeStep from './steps/WhichChangeStep.tsx';
import { listTaskProblems } from './taskCards.ts';
import { listTaskTimingGaps } from './taskTimeline.ts';
import TemplatesScreen from './TemplatesScreen.tsx';
import { useDraftReadiness } from './useDraftReadiness.ts';
import { useImplementationBackout } from './useImplementationBackout.ts';
import { useReleaseDetails } from './useReleaseDetails.ts';
import { useCreatedChangeSaver, type CreatedChangeSaver } from './useCreatedChangeSaver.ts';
import { useFinishRunner, type FinishRunner } from './useFinishRunner.ts';
import FixSaveStatus from './steps/FixSaveStatus.tsx';
import { useStartingPoint, type ChangeStartingPoint, type StartingPointHandle } from './useStartingPoint.ts';
import { useTemplateLibrary, type TemplateLibrary } from './useTemplateLibrary.ts';
import shellStyles from '../shell/WizardShell.module.css';
import styles from './ChangeWizard.module.css';

const CHANGE_JOB_KINDS: readonly WizardJobKind[] = ['newChange', 'modifyChange'];
// "Skip — nothing to change": every pre-filled step of a modify, and the two optional steps of a new change.
const MODIFY_SKIPPABLE_STEPS = new Set<ChangeWizardStepId>(['scope', 'aiDraft', 'details', 'planning', 'environments', 'tasks']);
const CREATE_SKIPPABLE_STEPS = new Set<ChangeWizardStepId>([]);
// Evidence is every file on the chosen Jira issues (owner's decision), so no files are chosen from this computer.
const NO_LOCAL_EVIDENCE_FILES: File[] = [];
const EDITED_MARK = ' (edited)';

/** The mode a job kind runs in. */
function readJobMode(jobKind: WizardJobKind): ChangeWizardMode {
  return jobKind === 'modifyChange' ? 'modify' : 'create';
}

/** Everything a step needs beyond the shared step props. */
interface StepExtras {
  choiceOptions: ReturnType<typeof useSnowChoiceOptions>['choiceOptions'];
  ctaskEnvironmentPlan: CtaskEnvironmentPlan;
  items: ReadinessItem[] | null;
  paperworkNeed: PaperworkNeed;
  runner: FinishRunner;
  /** A new change: saves each fix to its created changes as it is made (B3). Inactive on a modify. */
  saver: CreatedChangeSaver;
  /** Marks the job finished, so it is no longer offered to pick up again. */
  onFinishJob: () => void;
  editedStepIds: ChangeWizardStepId[];
  jiraEvidence: JiraEvidenceAttachment[];
  jobId: string;
  onExit: () => void;
  /** The job's one template library, shared by every part that saves a template. */
  library: TemplateLibrary;
  /** Throws this job away and goes back to the first screen. */
  onStartOver: () => void;
  /** "2 hour(s) ago" when the job was reopened (it was already under way); null for a fresh job. */
  resumedAgeText: string | null;
  /** How many of Copilot's texts were read on this step but not filled in yet. */
  onWaitingToFillChange?: (waitingFieldCount: number) => void;
}

/** What Next says while Copilot's answer is read but not filled in — the empty plans are not the user's to write (GH #544). */
const WAITING_TO_FILL_TEXT = 'Copilot’s answer is read but not in your change yet. Press the “Fill in” button above.';

/** The screen for one step. */
function renderStep(stepId: ChangeWizardStepId, stepProps: ChangeStepProps, extras: StepExtras): ReactElement {
  const withChoices = { ...stepProps, choiceOptions: extras.choiceOptions };
  const stepScreens: Record<ChangeWizardStepId, () => ReactElement> = {
    whichChange: () => <WhichChangeStep {...stepProps} onExit={extras.onExit} library={extras.library} />,
    scope: () => <ScopeStep {...stepProps} />,
    // The AI's text can always be edited by hand right here, before it goes into ServiceNow.
    aiDraft: () => <><AiDraftStep {...withChoices} jiraEvidence={extras.jiraEvidence} onWaitingToFillChange={extras.onWaitingToFillChange} /><WritingEditor crg={stepProps.crg} /></>,
    details: () => <DetailsStep {...withChoices} />,
    planning: () => <PlanningStep {...withChoices} />,
    environments: () => <EnvironmentsStep {...withChoices} />,
    tasks: () => <TasksStep {...stepProps} library={extras.library} />,
    checkPicks: () => <CheckPicksStep {...withChoices} />,
    createChanges: () => <CreateNowStep {...stepProps} runner={extras.runner} taskNamesByEnvironment={readTaskNamesByEnvironment(stepProps.crg.state)} jiraEvidence={extras.jiraEvidence} />,
    checks: () => <ChecksStep {...stepProps} items={extras.items} saver={extras.saver.isActive ? extras.saver : undefined} />,
    paperwork: () => <ProductionPaperworkStep {...stepProps} paperworkNeed={extras.paperworkNeed} />,
    finish: () => <CreateResultStep {...stepProps} library={extras.library} runner={extras.runner} taskNamesByEnvironment={readTaskNamesByEnvironment(stepProps.crg.state)} editedStepIds={extras.editedStepIds} evidenceFileCount={extras.jiraEvidence.length} saver={extras.saver.isActive ? extras.saver : undefined} />,
  };
  return stepScreens[stepId]();
}

/** Each environment's tasks as the cards stand now. */
function readTaskNamesByEnvironment(draft: CrgDraftState) {
  return listTaskLabelsByEnvironment(draft.changeTasks, readEnabledPlanEnvironments(draft));
}

/** The done-when facts for the draft in hand. */
function buildProgress(crg: CrgHook, session: ChangeWizardSession, items: ReadinessItem[] | null, paperworkNeed: PaperworkNeed): ChangeWizardProgress {
  return {
    mode: session.mode,
    isChangeLoaded: session.modify !== null,
    selectedIssueCount: crg.state.selectedIssueKeys.size,
    detailsGaps: readDetailsGaps(crg.state),
    // The task timings come from the "Copilot writes it" round (owner, Dec 12), so that step, not the tasks step, waits on them.
    planningGaps: [...readPlanningGaps(crg.state), ...listTaskTimingGaps(crg.state)],
    environmentProblems: readEnvironmentProblems(crg.state),
    taskProblems: listTaskProblems(crg.state.changeTasks, readEnabledPlanEnvironments(crg.state), session.mode),
    reviewedStepIds: session.reviewedStepIds,
    isChecksSatisfied: session.areChecksAcknowledged || (items ? isReady(items) : session.wereChecksReady),
    isRiskCheckDone: hasRunRiskCheck(session),
    paperworkNeed,
    isPaperworkDone: session.isPaperworkDone,
    areChangesCreated: haveAllChangesBeenCreated(crg, session),
    isStartedFromPicks: isStartedFromPicks(crg, session),
    planningAnswerGaps: readPlanningAnswerGaps(crg.state),
    taskCount: crg.state.changeTasks.length,
  };
}

/** A new change opened from a template, or copied from a change raised before (and the copy went through). */
function isStartedFromPicks(crg: CrgHook, session: ChangeWizardSession): boolean {
  if (session.linkedTemplate) return true;
  return crg.state.cloneChgNumber.trim() !== '' && !crg.state.isCloning && !crg.state.cloneError;
}

/** A new change: every environment switched on already has its change in ServiceNow. */
function haveAllChangesBeenCreated(crg: CrgHook, session: ChangeWizardSession): boolean {
  const enabledEnvironments = readEnabledPlanEnvironments(crg.state);
  const createdLabels = new Set(session.createdChanges.map((createdChange) => createdChange.environmentLabel));
  return enabledEnvironments.length > 0 && enabledEnvironments.every((environmentLabel) => createdLabels.has(environmentLabel));
}

/** Whether a modify's save has already run (so its button now leads home). */
function hasFinishAttempt(session: ChangeWizardSession, runner: FinishRunner): boolean {
  return runner.phase.kind === 'done' || session.createdChanges.length > 0 || session.failureText !== null;
}

/** "2 changes and 3 tasks" — what pressing Create will make, counted from the cards as they stand. */
function describeCreateCount(draft: CrgDraftState): string {
  const changeCount = readEnabledPlanEnvironments(draft).length;
  const taskCount = Object.values(readTaskNamesByEnvironment(draft)).reduce((runningTotal, taskNames) => runningTotal + (taskNames?.length ?? 0), 0);
  return `${changeCount} change${changeCount === 1 ? '' : 's'} and ${taskCount} task${taskCount === 1 ? '' : 's'}`;
}

/** "Create in ServiceNow": Next says exactly what it makes, makes it, then moves on once it all exists. */
function readCreateNowGate(runner: FinishRunner, progress: ChangeWizardProgress, draft: CrgDraftState) {
  if (runner.phase.kind === 'working') return { canGoNext: false, nextBlockedReason: runner.phase.message, nextLabel: 'Working…' };
  if (progress.areChangesCreated) return { canGoNext: true, nextLabel: undefined };
  return { canGoNext: true, nextLabel: `Yes, create ${describeCreateCount(draft)}` };
}

/**
 * A new change whose created changes hold edits not in ServiceNow yet — said on the steps between "Create" and the last
 * step (which shows its own card). Shown only when something truly is unsaved: every fix is saved as it is made.
 */
function UnsavedChangesBanner({ saver, currentStepId }: { saver: CreatedChangeSaver; currentStepId: ChangeWizardStepId }) {
  const unsavedNumbers = saver.unsavedChangeNumbers;
  if (!saver.isActive || unsavedNumbers.length === 0 || currentStepId === 'createChanges' || currentStepId === 'finish') return null;
  return (
    <p className={styles.noticeText} role="note">
      {`⚠ Your latest edits are not in ${unsavedNumbers.join(' and ')} yet. They are saved to ServiceNow when you press Next.`}
    </p>
  );
}

/** A new change's last step: a summary, whose button leads home (its fixes were saved as they were made). */
function readCreateFinishGate(runner: FinishRunner) {
  if (runner.phase.kind === 'working') return { canGoNext: false, nextBlockedReason: runner.phase.message, nextLabel: 'Working…' };
  return { canGoNext: true, nextLabel: 'Back to home' };
}

/** The Next button on the last step: a modify runs its save, or goes home once it has run; a new change goes home. */
function readFinishGate(session: ChangeWizardSession, runner: FinishRunner, progress: ChangeWizardProgress) {
  if (session.mode === 'create') return readCreateFinishGate(runner);
  if (runner.phase.kind === 'working') return { canGoNext: false, nextBlockedReason: runner.phase.message, nextLabel: 'Working…' };
  if (runner.phase.kind === 'conflicts') return { canGoNext: false, nextBlockedReason: 'Choose what to do about the values changed in ServiceNow.', nextLabel: 'Save the change' };
  if (hasFinishAttempt(session, runner)) return { canGoNext: true, nextLabel: 'Back to home' };
  const firstUnfinishedStepId = deriveChangeWizardStep({ ...progress, reviewedStepIds: [...progress.reviewedStepIds, 'finish'] });
  const nextLabel = 'Save the change';
  if (firstUnfinishedStepId !== 'finish') return { canGoNext: false, nextBlockedReason: `Finish “${readStepTitle(firstUnfinishedStepId, session.mode)}” first.`, nextLabel };
  return { canGoNext: true, nextLabel };
}

/** The shell's steps, with a modify's edited steps marked. */
function markEditedSteps(shellSteps: GuidedFlowStep[], editedStepIds: readonly ChangeWizardStepId[]): GuidedFlowStep[] {
  return shellSteps.map((shellStep) => (editedStepIds.includes(shellStep.id as ChangeWizardStepId) ? { ...shellStep, title: `${shellStep.title}${EDITED_MARK}` } : shellStep));
}

/** Which environment's change each task goes on, from the ticks on each card. */
function buildTaskPlan(draft: CrgDraftState): CtaskEnvironmentPlan {
  return buildCtaskEnvironmentPlan(draft.changeTasks, readEnabledPlanEnvironments(draft));
}

/** The job's session from the store, and the way to change it. */
function useJobSession(job: WizardJob) {
  const storedSession = useChangeWizardSessionStore((state) => state.sessions[job.jobId]);
  const session = useMemo(() => storedSession ?? createChangeWizardSession(readJobMode(job.kind)), [storedSession, job.kind]);
  const updateSession = useCallback((update: Partial<ChangeWizardSession>) => useChangeWizardSessionStore.getState().updateSession(job.jobId, update), [job.jobId]);
  return { session, updateSession };
}

/** Toolbox's draft forgets environment ticks on reload; a resumed job puts them back once. */
function useRestoreEnvironments(crg: CrgHook, session: ChangeWizardSession) {
  const hasRestoredRef = useRef(false);
  const { updateEnvironment } = crg.actions;
  const savedEnvironments = session.enabledEnvironments;
  useEffect(() => {
    if (hasRestoredRef.current) return;
    hasRestoredRef.current = true;
    for (const { key, label } of DRAFT_ENVIRONMENTS) if (savedEnvironments.includes(label)) updateEnvironment(key, { isEnabled: true });
  }, [savedEnvironments, updateEnvironment]);
}

/** The draft with the session's remembered environment ticks put back — what the job looks like once restored. */
function applySavedEnvironments(draft: CrgDraftState, savedEnvironments: readonly PlanEnvironmentKey[]): CrgDraftState {
  const restoredDraft = { ...draft };
  for (const { stateKey, label } of DRAFT_ENVIRONMENTS) {
    if (savedEnvironments.includes(label)) restoredDraft[stateKey] = { ...draft[stateKey], isEnabled: true };
  }
  return restoredDraft;
}

/** Moves between steps, remembering the step and the environments on every move. */
function useStepNavigation(job: WizardJob, crg: CrgHook, session: ChangeWizardSession, updateSession: (update: Partial<ChangeWizardSession>) => void, progress: ChangeWizardProgress) {
  const [currentStepId, setCurrentStepId] = useState<ChangeWizardStepId>(session.currentStepId);
  const [hasResolvedResume, setHasResolvedResume] = useState(false);
  // React's "adjust state while rendering" pattern: a resumed job never lands ahead of a missing prerequisite.
  if (!hasResolvedResume) {
    setHasResolvedResume(true);
    setCurrentStepId(resolveResumeStep(session.currentStepId, progress));
  }
  const goToStep = (stepId: ChangeWizardStepId, extraUpdate: Partial<ChangeWizardSession> = {}) => {
    setCurrentStepId(stepId);
    updateSession({ ...extraUpdate, currentStepId: stepId, enabledEnvironments: readEnabledPlanEnvironments(crg.state) });
    useWizardJobStore.getState().recordStep(job.kind, stepId, Date.now());
  };
  return { currentStepId, goToStep };
}

/** One change job, from its first step to its result. */
function ChangeJob({ job, resumedAgeText, startingPoint, onExit, onStartOver }: { job: WizardJob; resumedAgeText: string | null; startingPoint: ChangeStartingPoint | null; onExit: () => void; onStartOver: () => void }) {
  const crg = useCrgState({ storageKey: buildChangeStorageKey(job.jobId) });
  const startingPointHandle = useStartingPoint(crg, startingPoint);
  const { session, updateSession } = useJobSession(job);
  const { choiceOptions } = useSnowChoiceOptions();
  const jiraEvidence = useTickedJiraEvidence(job.jobId, crg.state.selectedIssueKeys);
  const hasJiraEvidenceChoice = useJiraEvidenceChoiceStore((state) => Boolean(state.choices[job.jobId]));
  useRestoreEnvironments(crg, session);
  const library = useTemplateLibrary();
  const ctaskEnvironmentPlan = useMemo(() => buildTaskPlan(crg.state), [crg.state]);
  const editedStepIds = session.modify ? listEditedSteps(session.modify.loadedStepValues, readStepValues(crg.state)) : [];
  const paperworkNeed = readPaperworkNeed({ hasProduction: hasProductionEnvironment(crg.state), isRcpActive: isRcpPeriodActive(readRcpRulesEnabled(), readCentralTodayIso()) });
  // A resumed job is judged as it will be once its environment ticks are back.
  const restoredCrg = { ...crg, state: applySavedEnvironments(crg.state, session.enabledEnvironments) };
  const navigationProgress = buildProgress(restoredCrg, session, null, paperworkNeed);
  const { currentStepId, goToStep } = useStepNavigation(job, crg, session, updateSession, navigationProgress);
  useImplementationBackout(crg);
  useReleaseDetails(crg, session);
  const stepIds = listJobStepIds(navigationProgress);
  const isChecking = stepIds.indexOf(currentStepId) >= stepIds.indexOf('aiDraft');
  const issueKeys = useMemo(() => [...crg.state.selectedIssueKeys].sort(), [crg.state.selectedIssueKeys]);
  useDefaultJiraEvidenceTicks(job.jobId, issueKeys, isChecking);
  const { items } = useDraftReadiness(crg.state, session, isChecking, jiraEvidence);
  const progress = buildProgress(crg, session, items, paperworkNeed);
  const environmentValueByKey = buildEnvironmentValueByKey(choiceOptions.u_environment ?? []);
  const finishJob = () => useWizardJobStore.getState().finishJob(job.kind, Date.now());
  const runner = useFinishRunner({
    crg, session, updateSession, ctaskEnvironmentPlan, environmentValueByKey,
    evidenceFiles: NO_LOCAL_EVIDENCE_FILES, jiraEvidence, hasJiraEvidenceChoice, selectedIssueKeys: [...crg.state.selectedIssueKeys], editedStepIds, onFinished: finishJob,
  });
  const saver = useCreatedChangeSaver({ crg, session, updateSession, environmentValueByKey, ctaskEnvironmentPlan });
  useRememberChecksVerdict(items, session, updateSession);
  useCreatedTaskNumbers(session, updateSession);
  return (
    <ChangeJobShell
      job={job} crg={crg} session={session} updateSession={updateSession} progress={progress} currentStepId={currentStepId} goToStep={goToStep}
      startingPoint={startingPointHandle}
      extras={{ choiceOptions, ctaskEnvironmentPlan, items, paperworkNeed, runner, saver, onFinishJob: finishJob, editedStepIds, jiraEvidence, jobId: job.jobId, onExit, library, onStartOver, resumedAgeText }}
    />
  );
}

/** Keeps the last checks verdict in the session, so a resumed job knows it. */
function useRememberChecksVerdict(items: ReadinessItem[] | null, session: ChangeWizardSession, updateSession: (update: Partial<ChangeWizardSession>) => void) {
  useEffect(() => {
    if (items === null) return;
    const isAllReady = isReady(items);
    if (isAllReady !== session.wereChecksReady) updateSession({ wereChecksReady: isAllReady });
  }, [items, session.wereChecksReady, updateSession]);
}

interface ChangeJobShellProps {
  job: WizardJob;
  crg: CrgHook;
  session: ChangeWizardSession;
  updateSession: (update: Partial<ChangeWizardSession>) => void;
  progress: ChangeWizardProgress;
  currentStepId: ChangeWizardStepId;
  goToStep: (stepId: ChangeWizardStepId, extraUpdate?: Partial<ChangeWizardSession>) => void;
  startingPoint: StartingPointHandle;
  extras: StepExtras;
}

/** What the frame's top-right buttons act on. */
interface JobFrameActionsProps {
  createdChangeNumbers: readonly string[];
  onExit: () => void;
  onStartOver: () => void;
}

/** The frame's top-right buttons: "Save and leave" and "Start over". Templates are opened on step 1 and saved on the last step. */
function JobFrameActions({ createdChangeNumbers, onExit, onStartOver }: JobFrameActionsProps) {
  return (
    <>
      <button type="button" className={shellStyles.secondaryButton} onClick={onExit}>Save and leave</button>
      <StartOverControl createdChangeNumbers={createdChangeNumbers} onStartOver={onStartOver} />
    </>
  );
}

/** The guided frame around the current step. */
function ChangeJobShell(props: ChangeJobShellProps) {
  return <ChangeJobFrame {...props} />;
}

/** A job that was opened again: where it picks up, and that "Start over" begins afresh. */
function ResumeNotice({ resumedAgeText }: { resumedAgeText: string | null }) {
  const [isDismissed, setIsDismissed] = useState(false);
  if (resumedAgeText === null || isDismissed) return null;
  const ageText = resumedAgeText;
  return (
    <p className={styles.noticeText} role="status">
      {`Picking up where you left off (${ageText}). To begin a fresh one instead, press “Start over” at the top. `}
      <button type="button" className={styles.secondaryButton} onClick={() => setIsDismissed(true)}>Got it</button>
    </p>
  );
}

/**
 * The steps a Next here has shown the user. "Check your picks" shows the details, planning and tasks, so they count as
 * passed too: should the express lane break later, they stay done and the job does not walk them again.
 */
function readStepsSeenHere(currentStepId: ChangeWizardStepId): ChangeWizardStepId[] {
  return currentStepId === 'checkPicks' ? ['checkPicks', 'details', 'planning', 'tasks'] : [currentStepId];
}

/** Each of `stepIds` marked passed once. */
function markStepsReviewed(reviewedStepIds: readonly ChangeWizardStepId[], stepIds: readonly ChangeWizardStepId[]): ChangeWizardStepId[] {
  return stepIds.reduce<ChangeWizardStepId[]>((marked, stepId) => markStepReviewed(marked, stepId), [...reviewedStepIds]);
}

/** A step that left the job while on it (the express lane broke on "Check your picks") moves to the first open step. */
function useLeaveStepNoLongerInJob(stepIds: readonly ChangeWizardStepId[], currentStepId: ChangeWizardStepId, progress: ChangeWizardProgress, goToStep: ChangeJobShellProps['goToStep']) {
  const isStepInJob = stepIds.includes(currentStepId);
  const fallbackStepId = deriveChangeWizardStep(progress);
  useEffect(() => {
    if (!isStepInJob) goToStep(fallbackStepId, { returnToStepId: null });
  }, [isStepInJob, fallbackStepId, goToStep]);
}

/** The guided frame itself, around the current step. */
function ChangeJobFrame({ crg, session, updateSession, progress, currentStepId, goToStep, startingPoint, extras }: ChangeJobShellProps) {
  const stepIds = listJobStepIds(progress);
  const [waitingFieldCount, setWaitingFieldCount] = useState(0);
  useLeaveStepNoLongerInJob(stepIds, currentStepId, progress, goToStep);
  const currentIndex = stepIds.indexOf(currentStepId);
  const isFinishStep = currentStepId === 'finish';
  const completion = evaluateStepCompletion(currentStepId, progress);
  const finishGate = isFinishStep ? readFinishGate(session, extras.runner, progress)
    : currentStepId === 'createChanges' ? readCreateNowGate(extras.runner, progress, crg.state) : null;
  // Next goes to the next step that has something to do: a step with nothing to do is passed by (Q2).
  const moveForward = () => goToStep(readNextStepId(currentStepId, progress), { reviewedStepIds: markStepsReviewed(session.reviewedStepIds, readStepsSeenHere(currentStepId)) });
  // Opened from a fix button: Next goes straight back to where the fix was asked for (GH #468) — while that step is
  // still part of the job ("Check your picks" leaves it once the express lane breaks).
  const returnStepId = session.returnToStepId && session.returnToStepId !== currentStepId && stepIds.includes(session.returnToStepId) ? session.returnToStepId : null;
  const returnLabel = returnStepId ? `Back to “${readStepTitle(returnStepId, session.mode)}”` : undefined;
  const moveToStep = (stepId: ChangeWizardStepId, options?: StepMoveOptions) => goToStep(stepId, { returnToStepId: options?.shouldReturnHere ? currentStepId : null });
  // A finished step's chip jumps to it; going back to one offers the way straight back here.
  const jumpToStep = (stepId: string) => {
    const targetStepId = stepId as ChangeWizardStepId;
    goToStep(targetStepId, { returnToStepId: stepIds.indexOf(targetStepId) < currentIndex ? currentStepId : null });
  };

  function handleNext() {
    // A new change: an edit made on any step after its changes exist is saved to them as the user moves on (B3).
    if (extras.saver.isActive && !isFinishStep && currentStepId !== 'createChanges' && extras.saver.unsavedChangeNumbers.length > 0) extras.saver.requestSave('stepEdits');
    if (returnStepId) {
      goToStep(returnStepId, { reviewedStepIds: markStepReviewed(session.reviewedStepIds, currentStepId), returnToStepId: null });
      return;
    }
    if (currentStepId === 'createChanges' && !progress.areChangesCreated) {
      if (session.createdChanges.length > 0) extras.runner.retryMissing();
      else extras.runner.startCreate();
      return;
    }
    if (!isFinishStep) {
      if (currentStepId === 'scope' && session.mode === 'create' && crg.state.generatedShortDescription.trim() === '') crg.actions.generateDocs();
      moveForward();
      return;
    }
    if (session.mode === 'create') {
      // Done only when ServiceNow holds it all; otherwise the job stays open and Home says what is unsaved.
      if (extras.saver.unsavedChangeNumbers.length === 0) extras.onFinishJob();
      extras.onExit();
      return;
    }
    if (hasFinishAttempt(session, extras.runner)) extras.onExit();
    else extras.runner.startSave();
  }

  const isSkippable = (session.mode === 'modify' ? MODIFY_SKIPPABLE_STEPS : CREATE_SKIPPABLE_STEPS).has(currentStepId);
  return (
    <GuidedFlowShell
      steps={markEditedSteps(buildShellSteps(session.mode, currentStepId, progress), extras.editedStepIds)}
      phases={listChangeWizardPhases(session.mode)}
      onStepSelect={jumpToStep}
      shouldOfferShowMe
      currentStepId={currentStepId}
      canGoNext={finishGate ? finishGate.canGoNext : completion.canGoNext}
      nextBlockedReason={finishGate ? finishGate.nextBlockedReason : waitingFieldCount > 0 ? WAITING_TO_FILL_TEXT : completion.blockedReason}
      nextLabel={returnLabel ?? finishGate?.nextLabel}
      isSkippable={isSkippable}
      onNext={handleNext}
      onBack={() => goToStep(readPreviousStepId(currentStepId, progress), { returnToStepId: null })}
      onSkip={returnStepId ? handleNext : moveForward}
      advancedAction={<JobFrameActions createdChangeNumbers={session.createdChanges.map((createdChange) => createdChange.changeNumber)}
        onExit={extras.onExit} onStartOver={extras.onStartOver} />}
    >
      <ResumeNotice resumedAgeText={extras.resumedAgeText} />
      <StartingPointNotice startingPoint={startingPoint} />
      <UnsavedChangesBanner saver={extras.saver} currentStepId={currentStepId} />
      {extras.saver.isActive && currentStepId !== 'finish' ? <FixSaveStatus fixId="stepEdits" saver={extras.saver} /> : null}
      {session.mode === 'create' && session.createdChanges.length > 0 && (currentStepId === 'environments' || currentStepId === 'tasks')
        ? <p className={shellStyles.hint}>These changes are already in ServiceNow. Edits here are saved to them when you press Next, but a newly ticked environment or a new task is not added.</p>
        : null}
      {returnStepId ? <p className={shellStyles.hint}>{`Fix it here, then press “${returnLabel}” — no need to go through the other steps again.`}</p> : null}
      {renderStep(currentStepId, { crg, session, updateSession, goToStep: moveToStep }, { ...extras, onWaitingToFillChange: setWaitingFieldCount })}
    </GuidedFlowShell>
  );
}

interface ChangeLandingProps {
  resumableJobs: readonly WizardJob[];
  openJob: (jobKind: WizardJobKind, startingPoint?: ChangeStartingPoint | null) => void;
  onExit?: () => void;
  /** Home's tile choice, so the templates screen can open first. */
  entry?: ChangeEntry;
}

/**
 * The screens before a job opens: the two choices, and "Your templates". It owns the one template library for these
 * screens and is gone once a job opens.
 */
function ChangeLanding({ resumableJobs, openJob, onExit, entry }: ChangeLandingProps) {
  const library = useTemplateLibrary();
  const [isShowingTemplates, setIsShowingTemplates] = useState(entry === 'templates');

  function startFromTemplate(templateId: string) {
    const chosenTemplate = library.templates.find((template) => template.id === templateId);
    if (chosenTemplate) openJob('newChange', { kind: 'template', template: chosenTemplate, ctaskTemplates: library.ctaskTemplates });
  }

  if (isShowingTemplates) return <TemplatesScreen library={library} onUseTemplate={startFromTemplate} onBack={() => setIsShowingTemplates(false)} />;
  return (
    <ChooseModeStep resumableJobs={resumableJobs} onCreate={() => openJob('newChange')} onModify={() => openJob('modifyChange')}
      onOpenTemplates={() => setIsShowingTemplates(true)} onExit={onExit} />
  );
}

/**
 * What the change job takes. Inside the Wizard, `onExit` goes back to its Home. SNow Hub mounts the same flow with no
 * `onExit`: it is the flow's home, so the job's own first screen is where leaving a job lands.
 */
export type ChangeWizardProps = Partial<WizardJobProps> & { entry?: ChangeEntry };

/** Starts (or reopens) a job of this kind and returns it with how long ago it was last used, when it was reopened. */
function beginChangeJob(jobKind: WizardJobKind, nextStartingPoint: ChangeStartingPoint | null): { job: WizardJob; resumedAgeText: string | null } {
  const mode = readJobMode(jobKind);
  const { job, isResumed: isReopened } = useWizardJobStore.getState().startJob(jobKind, mode === 'modify' ? 'whichChange' : 'scope', Date.now());
  useChangeWizardSessionStore.getState().ensureSession(job.jobId, mode);
  // Opened from a template: the job works from it, so "Update template" saves into it rather than making another.
  if (nextStartingPoint?.kind === 'template') {
    useChangeWizardSessionStore.getState().updateSession(job.jobId, { linkedTemplate: { id: nextStartingPoint.template.id, name: nextStartingPoint.template.name } });
  }
  return { job, resumedAgeText: isReopened ? describeAge(job.updatedAt) : null };
}

/** The "Make or change a change" job. */
export default function ChangeWizard({ onExit, entry }: ChangeWizardProps) {
  const jobs = useWizardJobStore((state) => state.jobs);
  // Home's "Create" and "Fix" tiles skip the three-way menu: the job is already open on arrival.
  const [initialOpening] = useState(() => (entry === 'create' || entry === 'modify' ? beginChangeJob(entry === 'modify' ? 'modifyChange' : 'newChange', null) : null));
  // Home's "Start from a template" tile: the templates screen shows first, until a job is opened.
  const [landingEntry, setLandingEntry] = useState<ChangeEntry | undefined>(entry === 'templates' ? entry : undefined);
  const [activeJob, setActiveJob] = useState<WizardJob | null>(initialOpening?.job ?? null);
  const [startingPoint, setStartingPoint] = useState<ChangeStartingPoint | null>(null);
  // "2 hour(s) ago" when "Create" or "Modify" reopened a job already under way (there is only ever one of each).
  const [resumedAgeText, setResumedAgeText] = useState<string | null>(initialOpening?.resumedAgeText ?? null);
  const resumableJobs = CHANGE_JOB_KINDS.map((jobKind) => jobs[jobKind]).filter((job): job is WizardJob => job?.status === 'inProgress');

  function openJob(jobKind: WizardJobKind, nextStartingPoint: ChangeStartingPoint | null = null) {
    const opening = beginChangeJob(jobKind, nextStartingPoint);
    setResumedAgeText(opening.resumedAgeText);
    setLandingEntry(undefined);
    setStartingPoint(nextStartingPoint);
    setActiveJob(opening.job);
  }

  /** "Start over" inside a job: the job and everything it held are thrown away, and the first screen shows again. */
  function startOver(job: WizardJob) {
    useWizardJobStore.getState().discardJob(job.kind);
    useChangeWizardSessionStore.getState().removeSession(job.jobId);
    setStartingPoint(null);
    setActiveJob(null);
  }

  /** "Save and leave": the job stays saved; the first screen shows again (and the Wizard then goes on to its Home). */
  function leaveJob() {
    setStartingPoint(null);
    setActiveJob(null);
    onExit?.();
  }

  if (!activeJob) return <ChangeLanding resumableJobs={resumableJobs} openJob={openJob} onExit={onExit} entry={landingEntry} />;
  return <ChangeJob key={activeJob.jobId} job={activeJob} resumedAgeText={resumedAgeText} startingPoint={startingPoint} onExit={leaveJob} onStartOver={() => startOver(activeJob)} />;
}
