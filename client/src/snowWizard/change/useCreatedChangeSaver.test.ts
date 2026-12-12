// useCreatedChangeSaver.test.ts — Proves a fix on a new change's created CHGs is saved once the draft settles, to every
// change that differs, with a plain status per fix, and that a conflict waits for the user's choice.

import { act, renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCrgState } from '../../views/SnowHub/hooks/useCrgState.ts';
import { createChangeWizardSession, type ChangeWizardSession } from './changeWizardSession.ts';
import { buildSavedBaseline, type ChangeSyncWriters } from './createdChangeSync.ts';
import { useCreatedChangeSaver } from './useCreatedChangeSaver.ts';

vi.mock('../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: vi.fn() }));

const CREATED = [{ environmentLabel: 'REL' as const, changeNumber: 'CHG1' }, { environmentLabel: 'PRD' as const, changeNumber: 'CHG2' }];
const HELD = { backout_plan: '1. Roll back' };

function buildWriters(freshSnapshot: Record<string, string> = HELD): ChangeSyncWriters & { saveChange: ReturnType<typeof vi.fn> } {
  return { readSnapshot: vi.fn(async () => freshSnapshot), saveChange: vi.fn(async () => 'saved') };
}

/** The real draft hook and a session whose two changes were just created from it. */
function renderSaver(writers: ChangeSyncWriters, mode: 'create' | 'modify' = 'create') {
  return renderHook(() => {
    const crg = useCrgState({ storageKey: 'snowWizard:change:saver-test' });
    const [session, setSession] = useState<ChangeWizardSession>(() => ({
      ...createChangeWizardSession(mode), createdChanges: mode === 'create' ? CREATED : [],
      savedBaselines: Object.fromEntries(CREATED.map((createdChange) => [createdChange.changeNumber, buildSavedBaseline(crg.state, CREATED, createdChange, HELD)])),
    }));
    const updateSession = (update: Partial<ChangeWizardSession>) => setSession((current) => ({ ...current, ...update }));
    const saver = useCreatedChangeSaver({ crg, session, updateSession, environmentValueByKey: {}, ctaskEnvironmentPlan: {}, writers });
    return { crg, session, saver };
  });
}

describe('useCreatedChangeSaver', () => {
  beforeEach(() => localStorage.clear());

  it('has nothing unsaved right after create, and lists every change once a fix edits the writing', () => {
    const hookResult = renderSaver(buildWriters());
    expect(hookResult.result.current.saver.unsavedChangeNumbers).toEqual([]);
    act(() => hookResult.result.current.crg.actions.setChgPlanningContent({ backoutPlan: '1. Restore the previous build' }));
    expect(hookResult.result.current.saver.unsavedChangeNumbers).toEqual(['CHG1', 'CHG2']);
    expect(hookResult.result.current.session.unsavedChangeNumbers).toEqual(['CHG1', 'CHG2']);
  });

  it('saves a fix to every created change once the draft settles, and says so', async () => {
    const writers = buildWriters();
    const hookResult = renderSaver(writers);
    act(() => hookResult.result.current.crg.actions.setChgPlanningContent({ backoutPlan: '1. Restore the previous build' }));
    act(() => hookResult.result.current.saver.requestSave('riskCheck'));
    expect(hookResult.result.current.saver.statusByFix.riskCheck).toEqual({ kind: 'saving' });
    await waitFor(() => expect(hookResult.result.current.saver.statusByFix.riskCheck).toEqual({ kind: 'saved', changeNumbers: ['CHG1', 'CHG2'] }));
    expect(writers.saveChange).toHaveBeenCalledTimes(2);
    expect(hookResult.result.current.saver.unsavedChangeNumbers).toEqual([]);
    // Asking again with nothing new writes nothing more.
    act(() => hookResult.result.current.saver.requestSave('writing'));
    await waitFor(() => expect(hookResult.result.current.saver.statusByFix.writing?.kind).toBe('saved'));
    expect(writers.saveChange).toHaveBeenCalledTimes(2);
  });

  it('stops on a value someone else changed, then writes only when the user chooses "Save mine anyway"', async () => {
    const writers = buildWriters({ backout_plan: 'Edited in ServiceNow' });
    const hookResult = renderSaver(writers);
    act(() => hookResult.result.current.crg.actions.setChgPlanningContent({ backoutPlan: '1. Restore the previous build' }));
    act(() => hookResult.result.current.saver.requestSave('writing'));
    await waitFor(() => expect(hookResult.result.current.saver.statusByFix.writing?.kind).toBe('conflicts'));
    expect(writers.saveChange).not.toHaveBeenCalled();
    act(() => hookResult.result.current.saver.saveMineAnyway('writing'));
    await waitFor(() => expect(hookResult.result.current.saver.statusByFix.writing?.kind).toBe('saved'));
    expect(writers.saveChange).toHaveBeenCalledTimes(2);
  });

  it('says what was not saved and why, so "Try again" can retry it', async () => {
    const writers = buildWriters();
    writers.saveChange.mockRejectedValueOnce(new Error('ServiceNow is down'));
    const hookResult = renderSaver(writers);
    act(() => hookResult.result.current.crg.actions.setChgPlanningContent({ backoutPlan: '1. Restore the previous build' }));
    act(() => hookResult.result.current.saver.requestSave('writing'));
    await waitFor(() => expect(hookResult.result.current.saver.statusByFix.writing).toEqual({ kind: 'failed', reason: 'CHG1 refused it (ServiceNow is down)' }));
    expect(hookResult.result.current.saver.unsavedChangeNumbers).toEqual(['CHG1', 'CHG2']);
  });

  it('does nothing on a modify, which keeps its own explicit save', () => {
    const writers = buildWriters();
    const hookResult = renderSaver(writers, 'modify');
    expect(hookResult.result.current.saver.isActive).toBe(false);
    act(() => hookResult.result.current.saver.requestSave('writing'));
    expect(hookResult.result.current.saver.statusByFix.writing).toBeUndefined();
  });
});

