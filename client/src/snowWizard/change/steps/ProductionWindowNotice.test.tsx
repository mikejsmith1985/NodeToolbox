// ProductionWindowNotice.test.tsx — Proves the dates notice names the rule and offers the fix that fits where it is shown.

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CrgDraftState } from '../changeDraft.ts';
import ProductionWindowNotice from './ProductionWindowNotice.tsx';

const CLOSED_ENVIRONMENT = { isEnabled: false, plannedStartDate: '', plannedEndDate: '' };
const TUESDAY_DRAFT = {
  relEnvironment: CLOSED_ENVIRONMENT, pfixEnvironment: CLOSED_ENVIRONMENT,
  prdEnvironment: { isEnabled: true, plannedStartDate: '2026-12-29T16:00', plannedEndDate: '2026-12-29T20:00' },
} as unknown as CrgDraftState;

describe('ProductionWindowNotice', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-24T21:00:00Z'), toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('puts the next allowed night into the date boxes in one press', () => {
    const onUseWindow = vi.fn();
    render(<ProductionWindowNotice draft={TUESDAY_DRAFT} onUseWindow={onUseWindow} />);
    expect(screen.getByText(/not allowed in the restricted change period/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Use the next allowed night: Fri 2026-12-25 7:00 PM/ }));
    expect(onUseWindow).toHaveBeenCalledWith({ plannedStartDate: '2026-12-25T19:00', plannedEndDate: '2026-12-25T23:00' });
  });

  it('opens the dates instead, where the boxes are on another step', () => {
    const onChangeDates = vi.fn();
    render(<ProductionWindowNotice draft={TUESDAY_DRAFT} onChangeDates={onChangeDates} />);
    expect(screen.queryByRole('button', { name: /next allowed night/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change the dates' }));
    expect(onChangeDates).toHaveBeenCalledTimes(1);
  });
});
