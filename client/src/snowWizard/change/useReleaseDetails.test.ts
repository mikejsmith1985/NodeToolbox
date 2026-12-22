// useReleaseDetails.test.ts — Proves a late Implementation task gets the pasted details, beside the backout plan rule.

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readBackoutSectionFromDescription } from '../../views/SnowHub/chgFormula/ctaskReviewRecord.ts';
import { useCrgState } from '../../views/SnowHub/hooks/useCrgState.ts';
import { createChangeWizardSession } from './changeWizardSession.ts';
import { readReleaseDetails, upsertReleaseDetails } from './releaseDetails.ts';
import { buildBlankChangeTask } from './taskCards.ts';
import { useImplementationBackout } from './useImplementationBackout.ts';
import { useReleaseDetails } from './useReleaseDetails.ts';

vi.mock('../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: vi.fn(async () => ({ result: [] })) }));

describe('useReleaseDetails', () => {
  beforeEach(() => localStorage.clear());

  it('settles with both the release details and the backout plan on every Implementation task', () => {
    const session = createChangeWizardSession('create');
    const { result } = renderHook(() => {
      const crg = useCrgState({ storageKey: 'snowWizard:change:release-details-test' });
      useReleaseDetails(crg, session);
      useImplementationBackout(crg);
      return crg;
    });
    const addImplementationTask = (description: string) => act(() => result.current.actions.addChangeTask({
      ...buildBlankChangeTask(result.current.state), changeTaskType: 'implementation', description,
    }));
    act(() => result.current.actions.setChgPlanningContent({ backoutPlan: 'Re-run v1.4.0' }));
    addImplementationTask(upsertReleaseDetails('', 'tag v1.5.0'));
    addImplementationTask('Liquibase');
    expect(result.current.state.changeTasks).toHaveLength(2);
    for (const task of result.current.state.changeTasks) {
      expect(readReleaseDetails(task.description)).toBe('tag v1.5.0');
      expect(readBackoutSectionFromDescription(task.description)).toBe('Re-run v1.4.0');
    }
  });
});
