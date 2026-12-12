// useResumableJobState.test.ts — Proves a job's state is saved as it changes, picked up on the next open, repaired when
// needed, and forgotten on Start over or finish.

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useResumableJobState, type ResumableJobOptions } from './useResumableJobState.ts';
import { useWizardJobStore } from './wizardJobStore.ts';

interface DemoState { stepId: string; text: string; isBusy: boolean }
const FRESH: DemoState = { stepId: 'one', text: '', isBusy: false };
const options: ResumableJobOptions<DemoState> = {
  kind: 'reviewChange', firstStepId: 'one', createInitialState: () => ({ ...FRESH }), readStepId: (state) => state.stepId,
  repairSavedState: (saved) => ({ ...saved, isBusy: false }),
};

beforeEach(() => { localStorage.clear(); useWizardJobStore.setState({ jobs: {} }); });
afterEach(() => { localStorage.clear(); useWizardJobStore.setState({ jobs: {} }); });

describe('useResumableJobState', () => {
  it('does not save a job nobody touched', () => {
    renderHook(() => useResumableJobState(options));
    expect(useWizardJobStore.getState().jobs.reviewChange).toBeUndefined();
  });

  it('saves changes, and the next open picks them up with the busy flag repaired', () => {
    const first = renderHook(() => useResumableJobState(options));
    act(() => first.result.current.setState({ stepId: 'two', text: 'CHG1', isBusy: true }));
    expect(useWizardJobStore.getState().jobs.reviewChange?.stepId).toBe('two');
    first.unmount();

    const second = renderHook(() => useResumableJobState(options));
    expect(second.result.current.state).toEqual({ stepId: 'two', text: 'CHG1', isBusy: false });
    expect(second.result.current.resumedAgeText).toBe('0 minutes ago');
  });

  it('starts fresh and forgets the save on Start over', () => {
    const first = renderHook(() => useResumableJobState(options));
    act(() => first.result.current.setState({ stepId: 'two', text: 'x', isBusy: false }));
    act(() => first.result.current.startOver());
    expect(first.result.current.state).toEqual(FRESH);
    expect(first.result.current.resumedAgeText).toBeNull();
    expect(useWizardJobStore.getState().jobs.reviewChange).toBeUndefined();
  });

  it('forgets the save when the job is finished, and ignores a damaged save', () => {
    const first = renderHook(() => useResumableJobState(options));
    act(() => first.result.current.setState({ stepId: 'two', text: 'x', isBusy: false }));
    act(() => first.result.current.finishJob());
    expect(useWizardJobStore.getState().jobs.reviewChange).toBeUndefined();
    first.unmount();

    localStorage.setItem('snowWizard:reviewChange:broken', '{not json');
    useWizardJobStore.setState({ jobs: { reviewChange: { jobId: 'broken', kind: 'reviewChange', stepId: 'two', status: 'inProgress', updatedAt: Date.now(), payloadKey: 'snowWizard:reviewChange:broken' } } });
    const second = renderHook(() => useResumableJobState(options));
    expect(second.result.current.state).toEqual(FRESH);
  });
});
