// templateEditorDraft.test.ts — Checks what the template editor saves and its name rules.

import { describe, expect, it } from 'vitest';

import { buildEmptyCrgDraft, type CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import { buildTemplateEditorSaveDraft, countNewTaskTemplates, readTemplateNameProblem } from './templateEditorDraft.ts';

function buildTask(overrides: Partial<CtaskTemplate>): CtaskTemplate {
  return {
    id: 'task', name: 'Deploy', createdAt: '2026-12-01', shortDescription: 'Deploy', description: 'Run the job',
    assignmentGroup: { sysId: 'g1', displayName: 'ESI' }, assignedTo: { sysId: '', displayName: '' },
    plannedStartDate: '2026-12-02T10:00', plannedEndDate: '2026-12-02T11:00', closeNotes: 'Done', ...overrides,
  };
}

describe('buildTemplateEditorSaveDraft', () => {
  const savedTask = buildTask({ id: 'saved-1' });

  it('drops the writing and dates from the change and from new tasks', () => {
    const draft = { ...buildEmptyCrgDraft(), generatedShortDescription: 'Title', chgPlanningContent: { implementationPlan: 'Plan', testPlan: 'Test', backoutPlan: 'Back' }, changeTasks: [buildTask({ id: 'new-task' })] };
    const saveDraft = buildTemplateEditorSaveDraft(draft, []);
    expect(saveDraft.chgPlanningContent).toEqual({ implementationPlan: '', testPlan: '', backoutPlan: '' });
    expect(saveDraft.changeTasks[0]).toMatchObject({ shortDescription: 'Deploy', description: '', plannedStartDate: '', closeNotes: '' });
  });

  it('keeps an unchanged saved task whole so it is linked again rather than copied', () => {
    const stagedTask = { ...savedTask, id: 'staged', sourceTemplateId: 'saved-1' };
    const draft = { ...buildEmptyCrgDraft(), changeTasks: [stagedTask] };
    const saveDraft = buildTemplateEditorSaveDraft(draft, [savedTask]);
    expect(saveDraft.changeTasks[0]).toEqual(stagedTask);
    expect(countNewTaskTemplates(saveDraft, [savedTask])).toBe(0);
  });

  it('counts an edited or new task as a new task template', () => {
    const editedTask = { ...savedTask, id: 'staged', sourceTemplateId: 'saved-1', shortDescription: 'Deploy twice' };
    expect(countNewTaskTemplates({ changeTasks: [editedTask, buildTask({ id: 'other' })] }, [savedTask])).toBe(2);
  });
});

describe('readTemplateNameProblem', () => {
  const templates = [{ id: 't1', name: 'Monthly deploy' }, { id: 't2', name: 'Hotfix' }];

  it('needs a name', () => {
    expect(readTemplateNameProblem('  ', templates, null)).toBe('Give the template a name.');
  });

  it('refuses another template’s name, ignoring case', () => {
    expect(readTemplateNameProblem(' hotfix ', templates, 't1')).toBe('“Hotfix” is already a template. Pick another name.');
  });

  it('lets a template keep its own name', () => {
    expect(readTemplateNameProblem('Monthly deploy', templates, 't1')).toBeNull();
    expect(readTemplateNameProblem('Something new', templates, null)).toBeNull();
  });
});
