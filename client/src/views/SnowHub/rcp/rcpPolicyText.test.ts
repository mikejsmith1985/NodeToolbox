// rcpPolicyText.test.ts — The settings survive the trip to text and back, and a messy or partial text never loses a rule quietly.

import { describe, expect, it } from 'vitest';

import { BUILT_IN_RCP_POLICY } from './rcpPolicy.ts';
import { applyRcpPolicyText, findRcpPolicyProblems, listRcpPolicyChanges, writeRcpPolicyText } from './rcpPolicyText.ts';
import type { RcpPolicy } from './rcpPolicyTypes.ts';

const CHANGED_POLICY: RcpPolicy = {
  ...BUILT_IN_RCP_POLICY,
  firstDayIso: '2027-11-01',
  lastDayIso: '2028-01-20',
  window: { isOn: true, nights: ['Sat', 'Sun'], startTime: '22:00', endTime: '04:30' },
  leadTime: { isOn: false, businessDays: 5, riskLevels: ['High'] },
  extraRules: [
    { title: 'War room booked', isOn: true, field: null, words: [], instruction: 'A war room is booked for the whole window.' },
    { title: 'Rollback time', isOn: false, field: 'backoutPlan', words: ['minutes', 'hour'], instruction: 'Say how long the backout takes.' },
  ],
  email: { template: 'Subject: OK? {{change number}}\n\nHello {{director or manager}},\n\nPlease: approve.\n- a bullet', otherNightQuestions: '', processOwnerName: 'Smith, Pat' },
};

describe('writing and reading', () => {
  it('gives back exactly the same settings', () => {
    for (const policy of [BUILT_IN_RCP_POLICY, CHANGED_POLICY]) {
      const reading = applyRcpPolicyText(writeRcpPolicyText(policy), policy === CHANGED_POLICY ? BUILT_IN_RCP_POLICY : CHANGED_POLICY);
      expect(reading.problems).toEqual([]);
      expect(reading.policy).toEqual(policy);
    }
  });

  it('reads a reply in a code block, with talk around it, bold labels, bullets and curly quotes', () => {
    const reading = applyRcpPolicyText([
      'Here are your settings:', '```text', '=== PERIOD ===', '- **Last day:** 2027-03-31', '**=== RULE: JUSTIFICATION ===**',
      'Point: why now | “cannot wait”, deadline', '=== END ===', '```', 'One thing was unclear: the nights.',
    ].join('\n'), BUILT_IN_RCP_POLICY);
    expect(reading.problems).toEqual([]);
    expect(reading.policy).toEqual({
      ...BUILT_IN_RCP_POLICY, lastDayIso: '2027-03-31',
      justification: { isOn: true, points: [{ label: 'why now', words: ['cannot wait', 'deadline'] }] },
    });
  });

  it('keeps the old value for a line it cannot use, and says which line', () => {
    const reading = applyRcpPolicyText('=== PERIOD ===\nLast day: 2027-02-30\n=== RULE: WINDOW ===\nNights: weekends\nMood: good\n=== WEATHER ===\nx\n=== END ===', BUILT_IN_RCP_POLICY);
    expect(reading.policy).toEqual(BUILT_IN_RCP_POLICY);
    expect(reading.problems.join(' ')).toMatch(/2027-02-30.*weekends|weekends.*2027-02-30/);
    expect(reading.problems).toHaveLength(4);
  });

  it('warns when the text was cut off, and finds no settings in ordinary text', () => {
    expect(applyRcpPolicyText('=== PERIOD ===\nOn: No', BUILT_IN_RCP_POLICY).problems[0]).toMatch(/stops before/);
    expect(applyRcpPolicyText('Please tell me more.', BUILT_IN_RCP_POLICY).hasSettings).toBe(false);
  });

  it('drops the extra rules when the text says there are none', () => {
    expect(applyRcpPolicyText('=== EXTRA RULE ===\nTitle: none\n=== END ===', CHANGED_POLICY).policy.extraRules).toEqual([]);
  });
});

describe('checking before a save', () => {
  it('finds nothing wrong with the built-in rules', () => {
    expect(findRcpPolicyProblems(BUILT_IN_RCP_POLICY)).toEqual([]);
  });

  it('refuses an email that no longer names the director or manager it goes to', () => {
    const policy = { ...BUILT_IN_RCP_POLICY, email: { ...BUILT_IN_RCP_POLICY.email, template: 'Subject: {{change number}}\nHello {{CI owner}},' } };
    expect(findRcpPolicyProblems(policy)).toEqual(['The approval email must use {{director or manager}}.']);
  });

  it('refuses dates in the wrong order, and no nights only while that rule is on', () => {
    expect(findRcpPolicyProblems({ ...BUILT_IN_RCP_POLICY, firstDayIso: '2027-02-01' })).toEqual(['The first day is after the last day.']);
    const noNights = { ...BUILT_IN_RCP_POLICY.window, nights: [] };
    expect(findRcpPolicyProblems({ ...BUILT_IN_RCP_POLICY, window: noNights })).toHaveLength(1);
    expect(findRcpPolicyProblems({ ...BUILT_IN_RCP_POLICY, window: { ...noNights, isOn: false } })).toEqual([]);
  });

  it('lists what changed in words', () => {
    expect(listRcpPolicyChanges(BUILT_IN_RCP_POLICY, BUILT_IN_RCP_POLICY)).toEqual([]);
    const changes = listRcpPolicyChanges(BUILT_IN_RCP_POLICY, CHANGED_POLICY);
    expect(changes).toContain('Last day: 2027-01-19 → 2028-01-20');
    expect(changes).toContain('Submitted early rule: on → off');
    expect(changes).toContain('Approval email wording: changed');
  });
});
