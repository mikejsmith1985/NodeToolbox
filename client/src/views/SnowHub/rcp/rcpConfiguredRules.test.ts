// rcpConfiguredRules.test.ts — The checks and the approval email follow the settings: dates, nights, switches, extra rules, wording.

import { describe, expect, it } from 'vitest';

import { buildRcpApprovalEmailTemplate, type RcpApprovalEmailContext } from './rcpApprovalEmail.ts';
import { BUILT_IN_RCP_POLICY } from './rcpPolicy.ts';
import { buildRcpPolicyPrompt } from './rcpPolicyPrompt.ts';
import type { RcpPolicy } from './rcpPolicyTypes.ts';
import {
  checkApprovalAttached, checkImplementationWindow, checkJustification, checkLeadTime, completeRcpChecklist, describeRcpPeriod, describeRcpRules,
  findNextApprovedWindow, isRcpPeriodActive,
} from './rcpRules.ts';

const DAYTIME_POLICY: RcpPolicy = { ...BUILT_IN_RCP_POLICY, window: { isOn: true, nights: ['Wed'], startTime: '08:30', endTime: '17:00' } };
// Wednesday 14 Oct 2026, 9 AM to 11 AM Central (UTC-5).
const WEDNESDAY_MORNING = { plannedStartUtc: '2026-10-14T14:00:00Z', plannedEndUtc: '2026-10-14T16:00:00Z', totalEstimateMinutes: 60 };
const EMAIL_CONTEXT: RcpApprovalEmailContext = {
  changeNumber: 'CHG0012345', shortDescription: 'Recon deploy', environmentLabel: 'PRD', windowText: 'Wed 9 AM', plannedStartUtc: WEDNESDAY_MORNING.plannedStartUtc,
  configItemName: 'Recon Service', ciOwnerName: 'Lee, Jordan', directorName: 'Smith, Pat', riskLabel: 'Low', justification: '', backoutPlan: '',
};

describe('the period', () => {
  const futurePeriod: RcpPolicy = { ...BUILT_IN_RCP_POLICY, firstDayIso: '2027-11-01', lastDayIso: '2028-01-20' };

  it('covers a change once the period begins, or earlier when the change is planned inside it', () => {
    expect(isRcpPeriodActive(true, '2027-10-01', null, futurePeriod)).toBe(false);
    expect(isRcpPeriodActive(true, '2027-10-01', '2027-10-20T01:00:00Z', futurePeriod)).toBe(false);
    expect(isRcpPeriodActive(true, '2027-10-01', '2027-11-06T01:00:00Z', futurePeriod)).toBe(true);
    expect(isRcpPeriodActive(true, '2027-11-01', null, futurePeriod)).toBe(true);
    expect(isRcpPeriodActive(true, '2028-01-21', null, futurePeriod)).toBe(false);
  });

  it('is worded from its dates', () => {
    expect(describeRcpPeriod(futurePeriod)).toBe('Nov 1, 2027 to Jan 20, 2028');
    expect(describeRcpPeriod(BUILT_IN_RCP_POLICY)).toBe('until Jan 19, 2027');
  });
});

describe('the rules', () => {
  it('judges daytime hours on the days allowed', () => {
    expect(checkImplementationWindow(WEDNESDAY_MORNING, DAYTIME_POLICY).status).toBe('pass');
    expect(checkImplementationWindow({ ...WEDNESDAY_MORNING, plannedStartUtc: '2026-10-14T13:00:00Z' }, DAYTIME_POLICY).detail).toContain('between 8:30 AM and 5:00 PM CT');
    expect(checkImplementationWindow({ ...WEDNESDAY_MORNING, plannedEndUtc: '2026-10-14T22:30:00Z' }, DAYTIME_POLICY).detail).toContain('must close by 5:00 PM CT');
    expect(checkImplementationWindow(WEDNESDAY_MORNING, BUILT_IN_RCP_POLICY).status).toBe('fail');
  });

  it('finds the next allowed stretch from its own start time, and none for work longer than it', () => {
    expect(findNextApprovedWindow({ nowUtc: '2026-10-12T12:00:00Z', durationMinutes: 60, riskLabel: 'Low' }, DAYTIME_POLICY))
      .toEqual({ plannedStartUtc: '2026-10-14T13:30:00Z', plannedEndUtc: '2026-10-14T14:30:00Z' });
    expect(findNextApprovedWindow({ nowUtc: '2026-10-12T12:00:00Z', durationMinutes: 511, riskLabel: 'Low' }, DAYTIME_POLICY)).toBeNull();
  });

  it('uses the file types, words, days and risk levels set', () => {
    const policy: RcpPolicy = {
      ...BUILT_IN_RCP_POLICY,
      approval: { isOn: true, fileTypes: ['docx'] },
      justification: { isOn: true, points: [{ label: 'the cost', words: ['usd'] }] },
      leadTime: { isOn: true, businessDays: 1, riskLevels: ['Low'] },
    };
    expect(checkApprovalAttached(['ok.msg'], policy).status).toBe('fail');
    expect(checkApprovalAttached(['ok.DOCX'], policy).status).toBe('pass');
    expect(checkJustification('It saves 5 USD.', policy).status).toBe('pass');
    expect(checkJustification('usdollars', policy).detail).toBe('Make sure it explains the cost.');
    expect(checkLeadTime({ riskLabel: 'Low', todayIso: '2026-10-14', plannedStartUtc: '2026-10-15T14:00:00Z' }, policy).detail).toContain('1 are needed');
  });

  it('leaves out rules that are off and adds the extra ones', () => {
    const policy: RcpPolicy = {
      ...BUILT_IN_RCP_POLICY,
      director: { isOn: false },
      extraRules: [
        { title: 'War room', isOn: true, field: null, words: [], instruction: 'A war room is booked.' },
        { title: 'Switched off', isOn: false, field: null, words: [], instruction: 'Never asked.' },
        { title: 'Backout time', isOn: true, field: 'backoutPlan', words: ['minutes'], instruction: 'Say how long the backout takes.' },
      ],
    };
    const director = { ruleId: 'director', title: 'Director', status: 'fail', detail: '' } as const;
    const window = { ...director, ruleId: 'window' } as const;
    const readStatuses = (backoutPlan?: string) => completeRcpChecklist([window, director], { backoutPlan }, policy).map((result) => [result.ruleId, result.status]);
    expect(readStatuses('Takes 10 minutes.')).toEqual([['window', 'fail'], ['extra-1', 'check'], ['extra-3', 'pass']]);
    expect(readStatuses('Redeploy.')[2]).toEqual(['extra-3', 'check']);
    expect(readStatuses('')[2]).toEqual(['extra-3', 'fail']);
    // A text that was never read is a person's to confirm, never a failure.
    expect(readStatuses(undefined)[2]).toEqual(['extra-3', 'check']);
    expect(describeRcpRules(policy).map((rule) => rule.title)).not.toContain('Switched off');
    expect(describeRcpRules(policy)).toHaveLength(6);
  });
});

describe('the approval email', () => {
  it('uses the wording set, and marks a name it does not know instead of sending it raw', () => {
    const policy: RcpPolicy = {
      ...DAYTIME_POLICY,
      email: { template: 'Subject: {{change number}}\nHi {{Director or Manager}}{{and process owner}}, by {{period end}}. {{cost centre}}\n{{other night questions}}\nBye', otherNightQuestions: 'Why this day?', processOwnerName: '' },
    };
    expect(buildRcpApprovalEmailTemplate(EMAIL_CONTEXT, 'Doe, Sam', policy))
      .toBe('Subject: CHG0012345\nHi Smith, Pat and Doe, Sam, by January 19, 2027, at 7:00 p.m. Central Time. [CONFIRM: cost centre]\nBye');
    expect(buildRcpApprovalEmailTemplate({ ...EMAIL_CONTEXT, plannedStartUtc: '2026-10-15T14:00:00Z' }, '', policy)).toContain('Why this day?');
  });
});

describe('the Copilot prompt for new rules', () => {
  it('carries the new rules, the settings in force and the reply to give', () => {
    const prompt = buildRcpPolicyPrompt('  Freeze now ends March 5.  ', BUILT_IN_RCP_POLICY);
    expect(prompt).toContain('"""\nFreeze now ends March 5.\n"""');
    expect(prompt).toContain('Last day: 2027-01-19');
    expect(prompt).toContain('never to the CI owner');
    expect(prompt).toContain('=== END ===');
  });
});
