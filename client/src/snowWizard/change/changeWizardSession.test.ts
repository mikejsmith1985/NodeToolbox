// changeWizardSession.test.ts — Proves the change wizard keeps each job's own progress, survives a reload, and forgets on discard.

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  CHANGE_SESSION_STORAGE_KEY,
  buildChangeStorageKey,
  createChangeWizardSession,
  hasRunRiskCheck,
  markStepReviewed,
  recordRiskCheckRun,
  useChangeWizardSessionStore,
  useUnsavedCreatedChangeNumbers,
} from './changeWizardSession.ts';
import { useWizardJobStore } from '../shell/wizardJobStore.ts';

describe('changeWizardSession', () => {
  beforeEach(() => {
    localStorage.clear();
    useChangeWizardSessionStore.setState({ sessions: {} });
  });

  it('starts a session on the first step of its mode', () => {
    expect(createChangeWizardSession('create')).toMatchObject({ mode: 'create', currentStepId: 'scope', reviewedStepIds: [], modify: null });
    expect(createChangeWizardSession('modify').currentStepId).toBe('whichChange');
  });

  it('keeps each job apart, and remembers it in the browser', () => {
    const store = useChangeWizardSessionStore.getState();
    store.ensureSession('job-a', 'create');
    store.ensureSession('job-b', 'modify');
    store.updateSession('job-a', { areChecksAcknowledged: true });
    const sessions = useChangeWizardSessionStore.getState().sessions;
    expect(sessions['job-a'].areChecksAcknowledged).toBe(true);
    expect(sessions['job-b'].areChecksAcknowledged).toBe(false);
    expect(localStorage.getItem(CHANGE_SESSION_STORAGE_KEY)).toContain('job-a');
  });

  it('never replaces a session that already exists', () => {
    const store = useChangeWizardSessionStore.getState();
    store.ensureSession('job-a', 'create');
    store.updateSession('job-a', { currentStepId: 'planning' });
    store.ensureSession('job-a', 'create');
    expect(useChangeWizardSessionStore.getState().sessions['job-a'].currentStepId).toBe('planning');
  });

  it('forgets a discarded job and its draft', () => {
    const store = useChangeWizardSessionStore.getState();
    store.ensureSession('job-a', 'create');
    localStorage.setItem(buildChangeStorageKey('job-a'), '{}');
    store.removeSession('job-a');
    expect(useChangeWizardSessionStore.getState().sessions['job-a']).toBeUndefined();
    expect(localStorage.getItem(buildChangeStorageKey('job-a'))).toBeNull();
  });

  it('names the draft slot the way the contract says', () => {
    expect(buildChangeStorageKey('abc')).toBe('snowWizard:change:abc');
  });

  it('adds a reviewed step once', () => {
    expect(markStepReviewed(['scope'], 'scope')).toEqual(['scope']);
    expect(markStepReviewed(['scope'], 'details')).toEqual(['scope', 'details']);
  });

  it('remembers that the Risk Check was run on one of the job\'s own changes, and only those count', () => {
    const createSession = { ...createChangeWizardSession('create'), createdChanges: [{ environmentLabel: 'REL' as const, changeNumber: 'CHG1' }, { environmentLabel: 'PRD' as const, changeNumber: 'CHG2' }] };
    expect(hasRunRiskCheck(createSession)).toBe(false);
    const checkedSession = { ...createSession, ...recordRiskCheckRun(createSession, 'CHG2') };
    expect(checkedSession.riskCheckedChangeNumbers).toEqual(['CHG2']);
    expect(hasRunRiskCheck(checkedSession)).toBe(true);
    expect(recordRiskCheckRun(checkedSession, 'CHG2').riskCheckedChangeNumbers).toEqual(['CHG2']);
    // A modify that loads a different change starts again: the check on the old one does not count.
    const modifySession = { ...createChangeWizardSession('modify'), riskCheckedChangeNumbers: ['CHG7'], modify: { changeNumber: 'CHG8', stateLabel: 'New', loadedSnapshot: {}, loadedStepValues: {}, existingTaskNames: [] } };
    expect(hasRunRiskCheck(modifySession)).toBe(false);
  });

  it('names on Home only the created changes that truly hold unsaved work (B3)', () => {
    useWizardJobStore.setState({ jobs: { newChange: { jobId: 'job-c', kind: 'newChange', stepId: 'checks', status: 'inProgress', updatedAt: 0, payloadKey: 'k' } } });
    const createdChanges = [{ environmentLabel: 'REL' as const, changeNumber: 'CHG1' }, { environmentLabel: 'PRD' as const, changeNumber: 'CHG2' }];
    useChangeWizardSessionStore.setState({ sessions: { 'job-c': { ...createChangeWizardSession('create'), createdChanges, unsavedChangeNumbers: [] } } });
    expect(renderHook(() => useUnsavedCreatedChangeNumbers()).result.current).toEqual([]);
    useChangeWizardSessionStore.setState({ sessions: { 'job-c': { ...createChangeWizardSession('create'), createdChanges, unsavedChangeNumbers: ['CHG2'] } } });
    expect(renderHook(() => useUnsavedCreatedChangeNumbers()).result.current).toEqual(['CHG2']);
    // An older job that never kept the list: unsaved until its last step saved it, as before.
    useChangeWizardSessionStore.setState({ sessions: { 'job-c': { ...createChangeWizardSession('create'), createdChanges } } });
    expect(renderHook(() => useUnsavedCreatedChangeNumbers()).result.current).toEqual(['CHG1', 'CHG2']);
    useWizardJobStore.setState({ jobs: {} });
  });
});
