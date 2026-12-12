// checkPicksSummary.test.ts — Proves "Check your picks" lists every pick by its plain name and spots unpicked answers.

import { describe, expect, it } from 'vitest';

import { buildEmptyCrgDraft } from '../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgDraftState } from './changeDraft.ts';
import { buildPickSections, readPlanningAnswerGaps } from './checkPicksSummary.ts';
import { buildBlankChangeTask } from './taskCards.ts';

const CHOICES = {
  category: [{ value: 'software', label: 'Software' }],
  type: [{ value: 'normal', label: 'Normal' }],
  impact: [{ value: '3', label: '3 - Low' }],
  u_change_tested: [{ value: 'yes', label: 'Yes' }],
};

/** A draft as a template leaves it: picks filled, no title or writing, PRD switched on with a window. */
function buildTemplateDraft(): CrgDraftState {
  const emptyDraft = buildEmptyCrgDraft();
  const draft: CrgDraftState = {
    ...emptyDraft,
    chgBasicInfo: {
      ...emptyDraft.chgBasicInfo, category: 'software', changeType: 'normal',
      assignmentGroup: { sysId: 'group-1', displayName: 'Payments Team' }, assignedTo: { sysId: 'user-1', displayName: 'Jane Doe' },
      configItem: { sysId: 'ci-1', displayName: 'Payments API' },
    },
    chgPlanningAssessment: { ...emptyDraft.chgPlanningAssessment, impact: '3', hasBeenTested: 'yes', canBeBackedOut: 'yes', successProbability: 'high' },
    prdEnvironment: { ...emptyDraft.prdEnvironment, isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00' },
  };
  const deployTask = { ...buildBlankChangeTask(draft), shortDescription: 'Deploy', durationEstimates: { implementationMinutes: '30', validationMinutes: '15', backoutMinutes: '20' } };
  return { ...draft, changeTasks: [deployTask, buildBlankChangeTask(draft)] };
}

describe('buildPickSections', () => {
  it('groups the picks by the step that owns them, each by its plain name', () => {
    const sections = buildPickSections(buildTemplateDraft(), CHOICES);
    expect(sections.map((section) => [section.stepId, section.heading])).toEqual([
      ['details', 'About the change'], ['planning', 'How it will go'], ['environments', 'Where and when'], ['tasks', 'Tasks'],
    ]);
    expect(sections[0].rows).toEqual([
      { label: 'Title', value: 'Written from your Jira issues' },
      { label: 'Category', value: 'Software' },
      { label: 'Change type', value: 'Normal' },
      { label: 'Assignment group', value: 'Payments Team' },
      { label: 'Owner', value: 'Jane Doe' },
      { label: 'Configuration item', value: 'Payments API' },
    ]);
  });

  it('shows list labels for the answers, the raw value when the list lacks it, and skips unpicked extra answers', () => {
    const planningRows = buildPickSections(buildTemplateDraft(), CHOICES)[1].rows;
    expect(planningRows).toEqual([
      { label: 'How many people does it affect?', value: '3 - Low' },
      { label: 'Has it been tested?', value: 'Yes' },
      { label: 'Can it be backed out?', value: 'yes' },
      { label: 'How likely is it to succeed?', value: 'high' },
    ]);
  });

  it('shows each window as entered, and each task with its changes and timing', () => {
    const sections = buildPickSections(buildTemplateDraft(), CHOICES);
    expect(sections[2].rows).toEqual([{ label: 'PRD', value: '2026-10-24 22:00 to 2026-10-25 01:00 (Central time)' }]);
    expect(sections[3].rows[0].label).toBe('Deploy');
    expect(sections[3].rows[0].value).toMatch(/^On PRD, implementation 30 minutes/);
    expect(sections[3].rows[1]).toEqual({ label: 'Task 2', value: 'On PRD, no timing yet' });
  });

  it('says plainly when a pick is empty or a window is missing', () => {
    const emptyDraft = buildEmptyCrgDraft();
    const draft = { ...emptyDraft, relEnvironment: { ...emptyDraft.relEnvironment, isEnabled: true } };
    const sections = buildPickSections(draft, CHOICES);
    expect(sections[0].rows.find((row) => row.label === 'Owner')?.value).toBe('Not set');
    expect(sections[2].rows).toEqual([{ label: 'REL', value: 'No window yet' }]);
  });
});

describe('readPlanningAnswerGaps', () => {
  it('names only the main planning answers still unpicked', () => {
    expect(readPlanningAnswerGaps(buildTemplateDraft())).toEqual([]);
    const draft = buildTemplateDraft();
    expect(readPlanningAnswerGaps({ ...draft, chgPlanningAssessment: { ...draft.chgPlanningAssessment, hasBeenTested: '' } })).toEqual(['Has it been tested?']);
    // An older template may hold no answers at all.
    const answersMissing = { ...draft, chgPlanningAssessment: {} as typeof draft.chgPlanningAssessment };
    expect(readPlanningAnswerGaps(answersMissing)).toHaveLength(4);
    expect(buildPickSections(answersMissing, CHOICES)[1].rows[0]).toEqual({ label: 'How many people does it affect?', value: 'Not set' });
  });
});
