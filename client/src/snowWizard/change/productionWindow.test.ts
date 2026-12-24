// productionWindow.test.ts — Proves a Production window the restricted period does not allow is caught from its dates alone.

import { afterEach, describe, expect, it } from 'vitest';

import type { CrgDraftState } from './changeDraft.ts';
import { readBrokenWindowRule } from './productionWindow.ts';

// The key Toolbox's rule switch is kept under (rcpApprovalEmail.ts).
const RCP_RULES_ENABLED_STORAGE_KEY = 'tbxRcpRulesEnabled';
const DEC_24_AFTERNOON = new Date('2026-12-24T21:00:00Z');

function buildDraft(plannedStartDate: string, plannedEndDate: string, isProduction = true): CrgDraftState {
  const closedEnvironment = { isEnabled: false, plannedStartDate: '', plannedEndDate: '' };
  const openEnvironment = { isEnabled: true, plannedStartDate, plannedEndDate };
  return {
    relEnvironment: isProduction ? closedEnvironment : openEnvironment,
    prdEnvironment: isProduction ? openEnvironment : closedEnvironment,
    pfixEnvironment: closedEnvironment,
  } as unknown as CrgDraftState;
}

describe('readBrokenWindowRule', () => {
  afterEach(() => localStorage.clear());

  it('catches a Tuesday afternoon and offers the next allowed night of the same length', () => {
    const brokenRule = readBrokenWindowRule(buildDraft('2026-12-29T16:00', '2026-12-29T20:00'), DEC_24_AFTERNOON);
    expect(brokenRule?.reason).toContain('no work is allowed between 5:00 AM and 7:00 PM CT');
    expect(brokenRule?.nextWindow).toEqual({
      plannedStartDate: '2026-12-25T19:00', plannedEndDate: '2026-12-25T23:00', label: 'Fri 2026-12-25 7:00 PM → Fri 2026-12-25 11:00 PM CT',
    });
  });

  it('says nothing for an allowed night, a missing date, or a change that is not for Production', () => {
    expect(readBrokenWindowRule(buildDraft('2026-12-27T19:00', '2026-12-27T23:00'), DEC_24_AFTERNOON)).toBeNull();
    expect(readBrokenWindowRule(buildDraft('2026-12-29T16:00', ''), DEC_24_AFTERNOON)).toBeNull();
    expect(readBrokenWindowRule(buildDraft('2026-12-29T16:00', '2026-12-29T20:00', false), DEC_24_AFTERNOON)).toBeNull();
  });

  it('says nothing once the restricted period is over, or when its rules are switched off', () => {
    const draft = buildDraft('2027-02-02T16:00', '2027-02-02T20:00');
    expect(readBrokenWindowRule(draft, new Date('2027-01-25T18:00:00Z'))).toBeNull();
    localStorage.setItem(RCP_RULES_ENABLED_STORAGE_KEY, 'false');
    expect(readBrokenWindowRule(draft, DEC_24_AFTERNOON)).toBeNull();
  });

  it('offers no night for work too long to fit one', () => {
    expect(readBrokenWindowRule(buildDraft('2026-12-29T08:00', '2026-12-29T22:00'), DEC_24_AFTERNOON)?.nextWindow).toBeNull();
  });
});
