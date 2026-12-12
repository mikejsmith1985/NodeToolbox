// newChangePrefill.test.ts — Proves the new-change prefill: you for Owner and Requested by, last time's group, nothing overwritten.

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCrgState } from '../../views/SnowHub/hooks/useCrgState.ts';
import { useWizardConnectionStore } from '../shell/wizardConnectionStore.ts';
import {
  LAST_ASSIGNMENT_GROUP_STORAGE_KEY, buildPrefillPatch, readRememberedAssignmentGroup, rememberAssignmentGroup, useNewChangePrefill,
} from './newChangePrefill.ts';

vi.mock('../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: vi.fn(async () => ({ result: [] })) }));

const ME = { sysId: 'me-1', displayName: 'Smith, Jane' };
const TEAM = { sysId: 'grp-1', displayName: 'Payments Team' };
const EMPTY = { sysId: '', displayName: '' };

beforeEach(() => {
  localStorage.clear();
  useWizardConnectionStore.getState().resetConnections();
});

describe('remembered Assignment group', () => {
  it('round-trips a picked group and ignores an unpicked one or unreadable storage', () => {
    expect(readRememberedAssignmentGroup()).toBeNull();
    rememberAssignmentGroup({ sysId: '', displayName: 'typed only' });
    expect(readRememberedAssignmentGroup()).toBeNull();
    rememberAssignmentGroup(TEAM);
    expect(readRememberedAssignmentGroup()).toEqual(TEAM);
    localStorage.setItem(LAST_ASSIGNMENT_GROUP_STORAGE_KEY, '{not json');
    expect(readRememberedAssignmentGroup()).toBeNull();
  });
});

describe('buildPrefillPatch', () => {
  it('fills only the empty boxes', () => {
    const patch = buildPrefillPatch({ assignedTo: EMPTY, requestedBy: { sysId: 'x', displayName: 'Already Set' }, assignmentGroup: EMPTY }, ME, TEAM);
    expect(patch).toEqual({ assignedTo: ME, assignmentGroup: TEAM });
  });

  it('offers nothing when there is no signed-in user and no remembered group', () => {
    expect(buildPrefillPatch({ assignedTo: EMPTY, requestedBy: EMPTY, assignmentGroup: EMPTY }, null, null)).toEqual({});
  });
});

describe('useNewChangePrefill', () => {
  function renderPrefill(isNewChange: boolean, storageKey: string) {
    return renderHook(() => {
      const crg = useCrgState({ storageKey });
      useNewChangePrefill(crg, isNewChange);
      return crg;
    });
  }

  it('fills Owner, Requested by and the remembered group on a new change once ServiceNow is connected', () => {
    rememberAssignmentGroup(TEAM);
    const { result } = renderPrefill(true, 'snowWizard:change:prefill-a');
    expect(result.current.state.chgBasicInfo.assignedTo).toEqual(EMPTY);
    act(() => useWizardConnectionStore.getState().setConnection('snow', { status: 'connected', identity: ME.displayName, identitySysId: ME.sysId }));
    expect(result.current.state.chgBasicInfo.assignedTo).toEqual(ME);
    expect(result.current.state.chgBasicInfo.requestedBy).toEqual(ME);
    expect(result.current.state.chgBasicInfo.assignmentGroup).toEqual(TEAM);
  });

  it('leaves a modify session alone', () => {
    const { result } = renderPrefill(false, 'snowWizard:change:prefill-b');
    act(() => useWizardConnectionStore.getState().setConnection('snow', { status: 'connected', identity: ME.displayName, identitySysId: ME.sysId }));
    expect(result.current.state.chgBasicInfo.assignedTo).toEqual(EMPTY);
  });

  it('does not refill a box the user cleared after the first fill', () => {
    act(() => useWizardConnectionStore.getState().setConnection('snow', { status: 'connected', identity: ME.displayName, identitySysId: ME.sysId }));
    const { result } = renderPrefill(true, 'snowWizard:change:prefill-c');
    expect(result.current.state.chgBasicInfo.assignedTo).toEqual(ME);
    act(() => result.current.actions.setChgBasicInfo({ assignedTo: EMPTY }));
    expect(result.current.state.chgBasicInfo.assignedTo).toEqual(EMPTY);
  });
});
