// checkPicksSummary.ts — Every pick of a change started from a template, as plain rows for "Check your picks" (pure).
//
// The template express lane (B2) passes by the details, planning and task screens when a template already filled them.
// This builds the one screen that shows those picks instead, grouped by the step that owns them, so each group can
// offer "Edit" straight to its own screen.

import type { SnowChoiceOptionMap } from '../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import { DETAIL_CHOICES, MAIN_ASSESSMENT_QUESTIONS, MORE_ASSESSMENT_QUESTIONS } from './assessmentQuestions.ts';
import { DRAFT_ENVIRONMENTS, readEnabledPlanEnvironments, type CrgDraftState } from './changeDraft.ts';
import type { ChangeWizardStepId } from './changeWizardSteps.ts';
import { readTaskEnvironmentTicks, type PlanEnvironmentKey } from './ctaskEnvironmentPlan.ts';
import { describeTaskCard } from './taskCards.ts';
import { describeTaskTiming } from './taskTimeline.ts';
import { CENTRAL_TIME_LABEL } from '../../utils/centralTime.ts';

/** One pick: what it is, and what was picked. */
export interface PickRow {
  label: string;
  value: string;
}

/** The picks one step owns. */
export interface PickSection {
  stepId: ChangeWizardStepId;
  heading: string;
  rows: PickRow[];
}

// Shown for a pick left empty, so a gap reads as a gap and not as a blank line.
const NOT_SET_TEXT = 'Not set';
// Shown while the title waits to be written from the Jira issues.
const TITLE_PENDING_TEXT = 'Written from your Jira issues';

/** The label ServiceNow shows for a picked value, or the value itself when the list has no label for it. */
function readChoiceLabel(choiceOptions: SnowChoiceOptionMap, choiceListName: string, value: string | undefined): string {
  if (!value || value.trim() === '') return NOT_SET_TEXT;
  return choiceOptions[choiceListName]?.find((option) => option.value === value)?.label ?? value;
}

/** A picked person, group or system by its name. */
function readReferenceName(reference: { displayName: string; sysId: string }): string {
  return reference.sysId === '' ? NOT_SET_TEXT : reference.displayName || reference.sysId;
}

/** "Tell us about the change": the title, the two list picks, and who and what it belongs to. */
function buildDetailsRows(draft: CrgDraftState, choiceOptions: SnowChoiceOptionMap): PickRow[] {
  const basicInfo = draft.chgBasicInfo;
  return [
    { label: 'Title', value: draft.generatedShortDescription.trim() || TITLE_PENDING_TEXT },
    ...DETAIL_CHOICES.map((detailChoice) => ({ label: detailChoice.question, value: readChoiceLabel(choiceOptions, detailChoice.choiceListName, basicInfo[detailChoice.stateKey]) })),
    { label: 'Assignment group', value: readReferenceName(basicInfo.assignmentGroup) },
    { label: 'Owner', value: readReferenceName(basicInfo.assignedTo) },
    { label: 'Configuration item', value: readReferenceName(basicInfo.configItem) },
  ];
}

/** Whether a planning answer is picked. An older template may not hold every answer at all, so a missing one counts as unpicked. */
function isAnswerPicked(answer: string | undefined): boolean {
  return (answer ?? '').trim() !== '';
}

/** "How will it go?": the main answers always, the others only when picked. */
function buildPlanningRows(draft: CrgDraftState, choiceOptions: SnowChoiceOptionMap): PickRow[] {
  const answers = draft.chgPlanningAssessment;
  const answeredMoreQuestions = MORE_ASSESSMENT_QUESTIONS.filter((assessmentQuestion) => isAnswerPicked(answers[assessmentQuestion.stateKey]));
  return [...MAIN_ASSESSMENT_QUESTIONS, ...answeredMoreQuestions].map((assessmentQuestion) => ({
    label: assessmentQuestion.question,
    value: readChoiceLabel(choiceOptions, assessmentQuestion.choiceListName, answers[assessmentQuestion.stateKey]),
  }));
}

/** "2026-10-24 22:00" from the form's "2026-10-24T22:00", as the user entered it. */
function formatFormDateTime(formDateTime: string): string {
  return formDateTime.replace('T', ' ');
}

/** "Where and when?": each environment switched on, with its window. */
function buildEnvironmentRows(draft: CrgDraftState): PickRow[] {
  return DRAFT_ENVIRONMENTS.filter(({ stateKey }) => draft[stateKey].isEnabled).map(({ stateKey, label }) => {
    const { plannedStartDate, plannedEndDate } = draft[stateKey];
    const hasWindow = plannedStartDate !== '' && plannedEndDate !== '';
    return { label, value: hasWindow ? `${formatFormDateTime(plannedStartDate)} to ${formatFormDateTime(plannedEndDate)} (${CENTRAL_TIME_LABEL})` : 'No window yet' };
  });
}

/** "Build the tasks": each card with the changes it goes on and its timing. */
function buildTaskRows(draft: CrgDraftState): PickRow[] {
  const enabledEnvironments = readEnabledPlanEnvironments(draft);
  return draft.changeTasks.map((card, cardIndex) => {
    const ticks = readTaskEnvironmentTicks(card, enabledEnvironments);
    const environmentLabels = (Object.keys(ticks) as PlanEnvironmentKey[]).filter((environmentKey) => ticks[environmentKey]);
    const placeText = environmentLabels.length > 0 ? `On ${environmentLabels.join(' and ')}` : 'On no change yet';
    const timingText = describeTaskTiming(card) || 'no timing yet';
    return { label: describeTaskCard(card, cardIndex), value: `${placeText}, ${timingText}` };
  });
}

/** Every pick of the change, grouped by the step that owns it, in the order the steps run. */
export function buildPickSections(draft: CrgDraftState, choiceOptions: SnowChoiceOptionMap): PickSection[] {
  return [
    { stepId: 'details', heading: 'About the change', rows: buildDetailsRows(draft, choiceOptions) },
    { stepId: 'planning', heading: 'How it will go', rows: buildPlanningRows(draft, choiceOptions) },
    { stepId: 'environments', heading: 'Where and when', rows: buildEnvironmentRows(draft) },
    { stepId: 'tasks', heading: 'Tasks', rows: buildTaskRows(draft) },
  ];
}

/** The main planning answers still unpicked, by their questions — these keep a change off the express lane. */
export function readPlanningAnswerGaps(draft: CrgDraftState): string[] {
  return MAIN_ASSESSMENT_QUESTIONS
    .filter((assessmentQuestion) => !isAnswerPicked(draft.chgPlanningAssessment[assessmentQuestion.stateKey]))
    .map((assessmentQuestion) => assessmentQuestion.question);
}
