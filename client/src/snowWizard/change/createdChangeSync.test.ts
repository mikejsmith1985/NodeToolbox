// createdChangeSync.test.ts — Proves a new change's created CHGs know what is not saved to them yet, and that saving
// writes only those, stops on a value someone else changed in ServiceNow, and remembers what was written.

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useCrgState, type CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgDraftState } from './changeDraft.ts';
import {
  buildSavedBaseline, listUnsavedChanges, saveUnsavedChanges, type ChangeSyncWriters, type SavedBaselines,
} from './createdChangeSync.ts';
import { createChangeWizardSession, type ChangeWizardSession } from './changeWizardSession.ts';

vi.mock('../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: vi.fn() }));

const BLANK = { sysId: '', displayName: '' };
const REL_CHANGE = { environmentLabel: 'REL' as const, changeNumber: 'CHG1' };
const PRD_CHANGE = { environmentLabel: 'PRD' as const, changeNumber: 'CHG2' };
const HELD_SNAPSHOT = { short_description: 'Payments 1.2', backout_plan: '1. Redeploy v1' };

function buildCard(cardId: string, shortDescription: string, environmentKeys?: Array<'REL' | 'PRD'>): CtaskTemplate {
  return { id: cardId, name: shortDescription, createdAt: '', shortDescription, description: '', assignmentGroup: BLANK, assignedTo: BLANK, plannedStartDate: '', plannedEndDate: '', closeNotes: '', environmentKeys } as CtaskTemplate;
}

/** A REL + PRD draft from the real hook, as it stood when both changes were created. */
function buildDraft(): CrgDraftState {
  const draft = renderHook(() => useCrgState({ storageKey: 'snowWizard:change:sync-test' })).result.current.state;
  return {
    ...draft,
    generatedShortDescription: 'Payments 1.2',
    chgPlanningContent: { implementationPlan: '1. Deploy', backoutPlan: '1. Redeploy v1', testPlan: '1. Smoke test' },
    relEnvironment: { ...draft.relEnvironment, isEnabled: true, configItem: { sysId: 'ci-rel', displayName: 'Release' } },
    prdEnvironment: { ...draft.prdEnvironment, isEnabled: true, configItem: { sysId: 'ci-prd', displayName: 'Production' } },
    changeTasks: [buildCard('c1', 'Deploy'), buildCard('c2', 'Business Checkout', ['PRD'])],
  };
}

/** A session whose two changes were saved exactly as `draft` holds them. */
function buildSavedSession(draft: CrgDraftState, snapshot?: Record<string, string>): ChangeWizardSession {
  const createdChanges = [REL_CHANGE, PRD_CHANGE];
  const savedBaselines: SavedBaselines = {
    CHG1: buildSavedBaseline(draft, createdChanges, REL_CHANGE, snapshot),
    CHG2: buildSavedBaseline(draft, createdChanges, PRD_CHANGE, snapshot),
  };
  return { ...createChangeWizardSession('create'), createdChanges, savedBaselines };
}

function buildWriters(freshSnapshot: Record<string, string> = HELD_SNAPSHOT): ChangeSyncWriters & { saveChange: ReturnType<typeof vi.fn> } {
  return {
    readSnapshot: vi.fn(async () => freshSnapshot),
    saveChange: vi.fn(async (saveInput: { createdChange: { changeNumber: string } }) => `${saveInput.createdChange.changeNumber} saved.`),
  };
}

describe('listUnsavedChanges', () => {
  it('finds nothing unsaved right after the changes were made', () => {
    const draft = buildDraft();
    expect(listUnsavedChanges(draft, buildSavedSession(draft))).toEqual([]);
  });

  it('marks every change whose writing differs, and the tasks only where that change\'s own tasks differ', () => {
    const draft = buildDraft();
    const session = buildSavedSession(draft);
    const editedDraft = {
      ...draft,
      chgPlanningContent: { ...draft.chgPlanningContent, backoutPlan: '1. Restore the previous build' },
      changeTasks: [draft.changeTasks[0], { ...draft.changeTasks[1], shortDescription: 'Business checkout (PRD)' }],
    };
    expect(listUnsavedChanges(editedDraft, session)).toEqual([
      { createdChange: REL_CHANGE, isChangeUnsaved: true, areTasksUnsaved: false },
      { createdChange: PRD_CHANGE, isChangeUnsaved: true, areTasksUnsaved: true },
    ]);
  });

  it('treats a job from before this rule as unsaved until its last step saved it', () => {
    const draft = buildDraft();
    const olderSession = { ...createChangeWizardSession('create'), createdChanges: [REL_CHANGE] };
    expect(listUnsavedChanges(draft, olderSession)).toEqual([{ createdChange: REL_CHANGE, isChangeUnsaved: true, areTasksUnsaved: true }]);
    expect(listUnsavedChanges(draft, { ...olderSession, hasSavedChanges: true })).toEqual([]);
  });
});

describe('saveUnsavedChanges', () => {
  const editDraft = (draft: CrgDraftState) => ({ ...draft, chgPlanningContent: { ...draft.chgPlanningContent, backoutPlan: '1. Restore the previous build' } });

  it('writes each unsaved change once — tasks only when they changed — and remembers what ServiceNow now holds', async () => {
    const draft = buildDraft();
    const session = buildSavedSession(draft, HELD_SNAPSHOT);
    const editedDraft = editDraft(draft);
    const writers = buildWriters();
    const outcome = await saveUnsavedChanges({ draft: editedDraft, session, environmentValueByKey: {}, ctaskEnvironmentPlan: {}, shouldOverwrite: false }, writers);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.savedNumbers).toEqual(['CHG1', 'CHG2']);
    expect(writers.saveChange.mock.calls.map(([saveInput]) => [saveInput.createdChange.changeNumber, saveInput.shouldSaveTasks])).toEqual([['CHG1', false], ['CHG2', false]]);
    expect(listUnsavedChanges(editedDraft, { ...session, savedBaselines: outcome.savedBaselines })).toEqual([]);
  });

  it('stops before writing a change someone else edited in ServiceNow since the Wizard last saved it', async () => {
    const draft = buildDraft();
    const session = buildSavedSession(draft, HELD_SNAPSHOT);
    const writers = buildWriters({ ...HELD_SNAPSHOT, backout_plan: 'Edited in ServiceNow' });
    const outcome = await saveUnsavedChanges({ draft: editDraft(draft), session, environmentValueByKey: {}, ctaskEnvironmentPlan: {}, shouldOverwrite: false }, writers);
    expect(writers.saveChange).not.toHaveBeenCalled();
    expect(outcome.stop).toMatchObject({ kind: 'conflicts', changeNumber: 'CHG1' });
    expect(outcome.stop?.kind === 'conflicts' ? outcome.stop.conflicts.map((conflict) => conflict.serviceNowValue) : []).toEqual(['Edited in ServiceNow']);
  });

  it('writes over their edit only when the user chose "Save mine anyway"', async () => {
    const draft = buildDraft();
    const writers = buildWriters({ ...HELD_SNAPSHOT, backout_plan: 'Edited in ServiceNow' });
    const outcome = await saveUnsavedChanges({ draft: editDraft(draft), session: buildSavedSession(draft, HELD_SNAPSHOT), environmentValueByKey: {}, ctaskEnvironmentPlan: {}, shouldOverwrite: true }, writers);
    expect(outcome.savedNumbers).toEqual(['CHG1', 'CHG2']);
  });

  it('keeps what did save and says why the rest did not', async () => {
    const draft = buildDraft();
    const writers = buildWriters();
    writers.saveChange.mockResolvedValueOnce('CHG1 saved.').mockRejectedValueOnce(new Error('ServiceNow said no'));
    const outcome = await saveUnsavedChanges({ draft: editDraft(draft), session: buildSavedSession(draft), environmentValueByKey: {}, ctaskEnvironmentPlan: {}, shouldOverwrite: false }, writers);
    expect(outcome.savedNumbers).toEqual(['CHG1']);
    expect(outcome.stop).toEqual({ kind: 'failed', changeNumber: 'CHG2', reason: 'ServiceNow said no' });
    expect(Object.keys(outcome.savedBaselines)).toEqual(['CHG1', 'CHG2']);
    expect(listUnsavedChanges(editDraft(draft), { ...buildSavedSession(draft), savedBaselines: outcome.savedBaselines }).map((unsaved) => unsaved.createdChange.changeNumber)).toEqual(['CHG2']);
  });
});
