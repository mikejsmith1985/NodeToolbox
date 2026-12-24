// rcpPolicy.test.ts — The restricted-period settings are saved, read back, and give way to newer built-in rules.

import { afterEach, describe, expect, it } from 'vitest';

import {
  BUILT_IN_RCP_POLICY, BUILT_IN_RCP_POLICY_DATE_ISO, fillLastDay, readRcpPolicy, readRcpPolicyInForce, resetRcpPolicy, saveRcpPolicy,
} from './rcpPolicy.ts';

const AFTER_BUILT_IN = new Date('2027-02-01T12:00:00Z');
const BEFORE_BUILT_IN = new Date(Date.parse(BUILT_IN_RCP_POLICY_DATE_ISO) - 1);

describe('rcpPolicy', () => {
  afterEach(() => localStorage.clear());

  it('starts with the built-in rules', () => {
    expect(readRcpPolicyInForce()).toEqual({ policy: BUILT_IN_RCP_POLICY, savedAtIso: null });
  });

  it('reads back exactly what was saved', () => {
    const changedPolicy = { ...BUILT_IN_RCP_POLICY, firstDayIso: '2027-11-01', lastDayIso: '2028-01-20', director: { isOn: false } };
    saveRcpPolicy(changedPolicy, localStorage, AFTER_BUILT_IN);
    expect(readRcpPolicyInForce()).toEqual({ policy: changedPolicy, savedAtIso: AFTER_BUILT_IN.toISOString() });
  });

  it('lets newer built-in rules replace settings saved before them', () => {
    saveRcpPolicy({ ...BUILT_IN_RCP_POLICY, lastDayIso: '2026-12-31' }, localStorage, BEFORE_BUILT_IN);
    expect(readRcpPolicy().lastDayIso).toBe(BUILT_IN_RCP_POLICY.lastDayIso);
  });

  it('keeps a switch and a process owner set before the settings became one record, until reset', () => {
    localStorage.setItem('tbxRcpRulesEnabled', 'false');
    localStorage.setItem('tbxRcpProcessOwnerName', 'Smith, Pat');
    expect(readRcpPolicy().isEnabled).toBe(false);
    expect(readRcpPolicy().email.processOwnerName).toBe('Smith, Pat');
    resetRcpPolicy();
    expect(readRcpPolicy()).toEqual(BUILT_IN_RCP_POLICY);
  });

  it('uses the built-in rules when what is stored is damaged', () => {
    localStorage.setItem('tbxRcpPolicy', '{not json');
    expect(readRcpPolicy()).toEqual(BUILT_IN_RCP_POLICY);
  });

  it('words the last day from the settings', () => {
    const policy = { ...BUILT_IN_RCP_POLICY, lastDayIso: '2028-02-05', lastDayEndTime: '' };
    expect(fillLastDay('{{last day short}} / {{last month short}} / {{last day}} / {{period end}}', policy)).toBe('Feb 5 / Feb / February 5, 2028 / February 5, 2028');
    expect(fillLastDay('{{period end}}', BUILT_IN_RCP_POLICY)).toBe('January 19, 2027, at 7:00 p.m. Central Time');
  });
});
