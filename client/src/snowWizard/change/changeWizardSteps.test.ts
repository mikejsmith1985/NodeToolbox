// changeWizardSteps.test.ts — Proves the change wizard's step order, done-when rules, resume rule and paperwork skip.

import { describe, expect, it } from 'vitest';

import {
  buildShellSteps,
  deriveChangeWizardStep,
  evaluateStepCompletion,
  isExpressLane,
  listChangeWizardPhases,
  listJobStepIds,
  listChangeWizardStepIds,
  listSkippedStepIds,
  listWalkStepIds,
  readNextStepId,
  readPaperworkNeed,
  readPreviousStepId,
  readStepTitle,
  resolveResumeStep,
  type ChangeWizardProgress,
} from './changeWizardSteps.ts';

/** Progress for a create job with every step's data complete and every step passed. */
function buildCompleteProgress(overrides: Partial<ChangeWizardProgress> = {}): ChangeWizardProgress {
  return {
    mode: 'create',
    isChangeLoaded: false,
    selectedIssueCount: 3,
    detailsGaps: [],
    planningGaps: [],
    environmentProblems: [],
    taskProblems: [],
    reviewedStepIds: ['scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'createChanges', 'checks', 'paperwork'],
    isChecksSatisfied: true,
    isRiskCheckDone: true,
    paperworkNeed: { isNeeded: false, reason: 'No Production environment is in this change.' },
    isPaperworkDone: false,
    areChangesCreated: true,
    ...overrides,
  };
}

describe('listChangeWizardStepIds', () => {
  it('runs Toolbox order, guided: every pick, Copilot, create in ServiceNow, then risk check and save', () => {
    expect(listChangeWizardStepIds('create')).toEqual([
      'scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'createChanges', 'checks', 'paperwork', 'finish',
    ]);
  });

  it('groups every step of each mode into exactly one stage', () => {
    for (const mode of ['create', 'modify'] as const) {
      const phases = listChangeWizardPhases(mode);
      // A new change's "Check your picks" joins the steps only on the express lane, but always has its stage.
      const stepIds = mode === 'create' ? [...listChangeWizardStepIds(mode), 'checkPicks'] : listChangeWizardStepIds(mode);
      expect(phases.flatMap((phase) => phase.stepIds).sort()).toEqual(stepIds.sort());
    }
    expect(listChangeWizardPhases('create').map((phase) => phase.label)).toEqual(['① Pick', '② Copilot writes it', '③ Create in ServiceNow', '④ Check & finish']);
  });

  it('names Copilot, the team\'s assistant, in the writing step instead of "Copilot"', () => {
    expect(readStepTitle('aiDraft', 'create')).toBe('Copilot writes it');
  });

  it('holds "Create in ServiceNow" until every environment has its change', () => {
    expect(evaluateStepCompletion('createChanges', buildCompleteProgress({ areChangesCreated: false })).blockedReason).toBe('Create the changes in ServiceNow first.');
    expect(evaluateStepCompletion('createChanges', buildCompleteProgress()).canGoNext).toBe(true);
  });

  it('starts a modify with "Which change?" and builds its tasks on the same step as a new change', () => {
    const modifyStepIds = listChangeWizardStepIds('modify');
    expect(modifyStepIds[0]).toBe('whichChange');
    expect(modifyStepIds).toContain('tasks');
    expect(modifyStepIds.at(-1)).toBe('finish');
  });

  it('times a modify\'s tasks before the AI writes the change, so the writing uses the new timeline', () => {
    const modifyStepIds = listChangeWizardStepIds('modify');
    expect(modifyStepIds.indexOf('tasks')).toBeLessThan(modifyStepIds.indexOf('aiDraft'));
  });
});

describe('evaluateStepCompletion', () => {
  it('holds Scope until at least one issue is chosen', () => {
    const scopeCompletion = evaluateStepCompletion('scope', buildCompleteProgress({ selectedIssueCount: 0 }));
    expect(scopeCompletion.canGoNext).toBe(false);
    expect(scopeCompletion.blockedReason).toMatch(/at least one Jira issue/);
  });

  it('names the missing details and planning values', () => {
    expect(evaluateStepCompletion('details', buildCompleteProgress({ detailsGaps: ['an owner', 'a category'] })).blockedReason)
      .toBe('Still needed: an owner, a category.');
    expect(evaluateStepCompletion('planning', buildCompleteProgress({ planningGaps: ['the backout plan'] })).canGoNext).toBe(true);
    expect(evaluateStepCompletion('aiDraft', buildCompleteProgress({ planningGaps: ['the backout plan'] })).blockedReason).toBe('Still needed: the backout plan.');
  });

  it('holds Environments and the task cards on their first problem', () => {
    expect(evaluateStepCompletion('environments', buildCompleteProgress({ environmentProblems: ['Tick at least one environment.'] })).blockedReason)
      .toBe('Tick at least one environment.');
    expect(evaluateStepCompletion('tasks', buildCompleteProgress({ taskProblems: ['Task 1 needs a short description.'] })).blockedReason)
      .toBe('Task 1 needs a short description.');
  });

  it('counts a step done only once it has been passed', () => {
    const progress = buildCompleteProgress({ reviewedStepIds: [] });
    expect(evaluateStepCompletion('planning', progress)).toEqual({ canGoNext: true, isDone: false });
  });

  it('holds Checks until they pass or are acknowledged', () => {
    expect(evaluateStepCompletion('checks', buildCompleteProgress({ isChecksSatisfied: false })).canGoNext).toBe(false);
  });

  it('holds Checks until the Copilot Risk Check has been run, even when the rest is acknowledged', () => {
    const progress = buildCompleteProgress({ isRiskCheckDone: false, isChecksSatisfied: true });
    expect(evaluateStepCompletion('checks', progress)).toEqual({ canGoNext: false, isDone: false, blockedReason: 'Run the Copilot Risk Check first.' });
    expect(deriveChangeWizardStep(progress)).toBe('checks');
  });

  it('lets paperwork go on when it is not needed, and holds it when it is needed and not done', () => {
    expect(evaluateStepCompletion('paperwork', buildCompleteProgress()).canGoNext).toBe(true);
    const neededProgress = buildCompleteProgress({ paperworkNeed: { isNeeded: true, reason: '' } });
    expect(evaluateStepCompletion('paperwork', neededProgress).canGoNext).toBe(false);
    expect(evaluateStepCompletion('paperwork', { ...neededProgress, isPaperworkDone: true }).canGoNext).toBe(true);
  });

  it('never counts Scope as needed on a modify', () => {
    expect(evaluateStepCompletion('scope', buildCompleteProgress({ mode: 'modify', selectedIssueCount: 0 })).canGoNext).toBe(true);
  });
});

describe('deriveChangeWizardStep and resolveResumeStep', () => {
  it('lands on the first step that is not done', () => {
    expect(deriveChangeWizardStep(buildCompleteProgress({ planningGaps: ['the test plan'] }))).toBe('aiDraft');
    expect(deriveChangeWizardStep(buildCompleteProgress())).toBe('finish');
  });

  it('never resumes ahead of a step whose prerequisites are missing', () => {
    const progress = buildCompleteProgress({ detailsGaps: ['Owner'] });
    expect(resolveResumeStep('checks', progress)).toBe('details');
    expect(resolveResumeStep('scope', progress)).toBe('scope');
  });

  it('falls back to the derived step for an unknown recorded step', () => {
    expect(resolveResumeStep('nonsense', buildCompleteProgress({ reviewedStepIds: [] }))).toBe('scope');
  });
});

describe('readPaperworkNeed', () => {
  it('is needed only for a Production change while the restricted change period applies', () => {
    expect(readPaperworkNeed({ hasProduction: true, isRcpActive: true }).isNeeded).toBe(true);
    expect(readPaperworkNeed({ hasProduction: false, isRcpActive: true })).toEqual({
      isNeeded: false, reason: 'No Production environment is in this change, so no approval email or change plan PDF is needed.',
    });
    expect(readPaperworkNeed({ hasProduction: true, isRcpActive: false }).reason).toMatch(/restricted change period/);
    expect(readPaperworkNeed({ hasProduction: true, isRcpActive: true, isApprovalNeeded: false }).reason).toMatch(/switched off/);
  });
});

describe('buildShellSteps', () => {
  it('marks done, current and to-do steps with plain titles', () => {
    const shellSteps = buildShellSteps('create', 'planning', buildCompleteProgress({ reviewedStepIds: ['scope', 'details'] }));
    expect(shellSteps[0]).toEqual({ id: 'scope', title: 'What\'s in this change?', state: 'done' });
    expect(shellSteps[1]).toEqual({ id: 'details', title: 'Tell us about the change', state: 'done' });
    expect(shellSteps[2]).toEqual({ id: 'planning', title: 'How will it go?', state: 'current' });
    expect(shellSteps[3].state).toBe('todo');
    expect(shellSteps.at(-1)?.title).toBe('All done');
  });

  it('calls the last step Save on a modify', () => {
    expect(buildShellSteps('modify', 'whichChange', buildCompleteProgress({ mode: 'modify' })).at(-1)?.title).toBe('Save the change');
  });
});

describe('steps with nothing to do (Q2)', () => {
  const NEEDED = { isNeeded: true, reason: 'This Production change falls in the restricted change period.' };

  it('passes Production paperwork by when it is not needed: Next from the checks goes straight to the last step', () => {
    const progress = buildCompleteProgress({ reviewedStepIds: [] });
    expect(listSkippedStepIds(progress)).toEqual(['paperwork']);
    expect(listWalkStepIds(progress)).not.toContain('paperwork');
    expect(readNextStepId('checks', progress)).toBe('finish');
    expect(readPreviousStepId('finish', progress)).toBe('checks');
    expect(evaluateStepCompletion('paperwork', progress).isDone).toBe(true);
  });

  it('keeps the paperwork step in the walk when a Director must approve', () => {
    const progress = buildCompleteProgress({ paperworkNeed: NEEDED, reviewedStepIds: [] });
    expect(listSkippedStepIds(progress)).toEqual([]);
    expect(readNextStepId('checks', progress)).toBe('paperwork');
  });

  it('shows the passed-by step as "skipped" with its reason as the hover text', () => {
    const shellSteps = buildShellSteps('create', 'finish', buildCompleteProgress());
    expect(shellSteps.find((shellStep) => shellStep.id === 'paperwork')).toEqual({
      id: 'paperwork', title: 'Production paperwork', state: 'skipped', skipReason: 'No Production environment is in this change.',
    });
  });

  it('never resumes onto a step that is now passed by', () => {
    const progress = buildCompleteProgress({ reviewedStepIds: ['scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'createChanges', 'checks'] });
    expect(resolveResumeStep('paperwork', progress)).toBe('finish');
  });
});

describe('the template express lane (B2)', () => {
  /** A new change just opened from a template: picks complete, Jira issues chosen, nothing passed yet. */
  function buildTemplateProgress(overrides: Partial<ChangeWizardProgress> = {}): ChangeWizardProgress {
    return buildCompleteProgress({
      reviewedStepIds: [], areChangesCreated: false, isStartedFromPicks: true, planningAnswerGaps: [], taskCount: 2,
      detailsGaps: ['Title'], planningGaps: ['the implementation plan'], ...overrides,
    });
  }

  it('asks only for the Jira issues and the windows, then shows every pick on one screen', () => {
    const progress = buildTemplateProgress();
    expect(isExpressLane(progress)).toBe(true);
    expect(listWalkStepIds(progress)).toEqual(['scope', 'environments', 'checkPicks', 'aiDraft', 'createChanges', 'checks', 'finish']);
    expect(readNextStepId('scope', progress)).toBe('environments');
    expect(readNextStepId('environments', progress)).toBe('checkPicks');
    expect(readPreviousStepId('aiDraft', progress)).toBe('checkPicks');
    expect(readStepTitle('checkPicks', 'create')).toBe('Check your picks');
  });

  it('shows the passed-by steps as done and still reachable, once their own checks pass', () => {
    const shellSteps = buildShellSteps('create', 'environments', buildTemplateProgress({ detailsGaps: [] }));
    const stateById = Object.fromEntries(shellSteps.map((shellStep) => [shellStep.id, shellStep.state]));
    expect(stateById).toMatchObject({ details: 'done', planning: 'done', tasks: 'done', environments: 'current', checkPicks: 'todo' });
  });

  it('keeps the tasks on the walk while a task card still has a problem', () => {
    const progress = buildTemplateProgress({ taskProblems: ['Task 1 needs a short description.'] });
    expect(listWalkStepIds(progress)).toEqual(['scope', 'environments', 'tasks', 'checkPicks', 'aiDraft', 'createChanges', 'checks', 'finish']);
  });

  it('falls back to the full walk when a pick is missing, the change was started blank, or it is a modify', () => {
    const fullWalk = ['scope', 'details', 'planning', 'environments', 'tasks', 'aiDraft', 'createChanges', 'checks', 'finish'];
    expect(listWalkStepIds(buildTemplateProgress({ detailsGaps: ['Owner'] }))).toEqual(fullWalk);
    expect(listWalkStepIds(buildTemplateProgress({ planningAnswerGaps: ['Has it been tested?'] }))).toEqual(fullWalk);
    expect(listWalkStepIds(buildTemplateProgress({ taskCount: 0 }))).toEqual(fullWalk);
    expect(listWalkStepIds(buildTemplateProgress({ isStartedFromPicks: false }))).toEqual(fullWalk);
    expect(isExpressLane(buildTemplateProgress({ mode: 'modify' }))).toBe(false);
  });

  it('resumes on "Check your picks" while the lane holds, and on the first open step once it breaks', () => {
    const onLane = buildTemplateProgress({ detailsGaps: [], reviewedStepIds: ['scope', 'environments'] });
    expect(listJobStepIds(onLane)).toContain('checkPicks');
    expect(resolveResumeStep('checkPicks', onLane)).toBe('checkPicks');
    expect(deriveChangeWizardStep(onLane)).toBe('checkPicks');
    const offLane = { ...onLane, detailsGaps: ['Owner'] };
    expect(listJobStepIds(offLane)).not.toContain('checkPicks');
    expect(resolveResumeStep('checkPicks', offLane)).toBe('details');
  });
});
