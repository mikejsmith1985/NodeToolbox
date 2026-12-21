// aiReplySections.test.ts — Proves a prose reply's sections are found by marker or by heading (GH #499).

import { describe, expect, it } from 'vitest';

import {
  buildSectionsFollowUpPrompt,
  isReplySplitIntoDrafts,
  listMissingSections,
  readReplySections,
  type ReplySection,
} from './aiReplySections.ts';

const SECTIONS: readonly ReplySection<'summary' | 'plan' | 'backout'>[] = [
  { key: 'summary', marker: 'SUMMARY', headingPattern: /^summary$/i },
  { key: 'plan', marker: 'PLAN', headingPattern: /^(?:implementation\s+)?plan$/i },
  { key: 'backout', marker: 'BACKOUT_PLAN', headingPattern: /^back[\s-]?out\s+plan$/i },
];

describe('readReplySections', () => {
  it('reads the asked-for markers, each value running to the next marker', () => {
    const sectionTexts = readReplySections('```text\nSUMMARY: Ship it\nPLAN: 1. Deploy\n2. Verify\nBACKOUT_PLAN: Revert\n```', SECTIONS);
    expect(sectionTexts).toEqual({ summary: 'Ship it', plan: '1. Deploy\n2. Verify', backout: 'Revert' });
  });

  it('reads headings an answer engine writes instead, dropping its intro and its closing offer', () => {
    const replyText = [
      'Here are the drafted fields.',
      '## **Summary**',
      'Ship the release',
      'Implementation Plan (REL then PRD)',
      '1. Deploy',
      'Back-out Plan:',
      '• Revert the deploy',
      'If you provide the missing details, I can finish the draft.',
    ].join('\n');
    expect(readReplySections(replyText, SECTIONS)).toEqual({ summary: 'Ship the release', plan: '1. Deploy', backout: '• Revert the deploy' });
  });

  it('never reads a list entry as a heading, and keeps a section named again as text of the one it is in', () => {
    const replyText = 'Summary: ship it\nPlan\n• Backout Plan: owner decides\nSummary: see above\nBackout Plan\nRevert';
    const sectionTexts = readReplySections(replyText, SECTIONS);
    expect(sectionTexts.plan).toBe('• Backout Plan: owner decides\nSummary: see above');
    expect(sectionTexts.summary).toBe('ship it');
    expect(sectionTexts.backout).toBe('Revert');
  });

  it('reads only the first draft when the reply writes a second one for another environment (GH #499)', () => {
    const replyText = [
      '1. REL (Release) Change Request',
      'Summary',
      '[REL] Ship it',
      'Backout Plan',
      'Revert REL',
      'Implementation Plan',
      '1. Deploy to REL',
      '',
      '2. PRD (Production) Change Request',
      '',
      '• Category: Software',
      'Summary',
      '[PRD] Ship it',
      'Backout Plan',
      'Revert PRD',
      'If your organization\'s template needs more, let me know.',
    ].join('\n');
    expect(readReplySections(replyText, SECTIONS)).toEqual({ summary: '[REL] Ship it', backout: 'Revert REL', plan: '1. Deploy to REL' });
    expect(isReplySplitIntoDrafts(replyText, SECTIONS)).toBe(true);
  });

  it('stops at a section heading written a second time on its own line, but not at one quoted with its value', () => {
    const replyText = 'Summary\nShip it\nPlan\nSummary: see above\n\nSummary\nShip it again';
    expect(readReplySections(replyText, SECTIONS)).toEqual({ summary: 'Ship it', plan: 'Summary: see above' });
    expect(isReplySplitIntoDrafts(replyText, SECTIONS)).toBe(true);
    expect(isReplySplitIntoDrafts('Summary\nShip it\nPlan\nSummary: see above', SECTIONS)).toBe(false);
  });

  it('keeps a later section\'s heading written again alone as a sub-heading of the section being read (owner, Dec 21)', () => {
    const replyText = 'Summary\nShip it\nPlan\n1. Deploy\nPlan\n2. Verify\nBackout Plan\nRevert';
    expect(readReplySections(replyText, SECTIONS)).toEqual({ summary: 'Ship it', plan: '1. Deploy\nPlan\n2. Verify', backout: 'Revert' });
    expect(isReplySplitIntoDrafts(replyText, SECTIONS)).toBe(false);
  });

  it('never calls a reply for one change a draft per environment (canHoldSeveralDrafts: false)', () => {
    const replyText = 'Summary\nShip it\nPlan\n1. Deploy\nProduction Change Request\nBackout Plan\nRevert\nSummary\nShip it again';
    const singleChange = { canHoldSeveralDrafts: false };
    expect(readReplySections(replyText, SECTIONS, singleChange)).toEqual({
      summary: 'Ship it', plan: '1. Deploy\nProduction Change Request', backout: 'Revert',
    });
    expect(isReplySplitIntoDrafts(replyText, SECTIONS, singleChange)).toBe(false);
    expect(isReplySplitIntoDrafts(replyText, SECTIONS)).toBe(true);
  });

  it('drops an "If your organization\'s…" closing offer', () => {
    const replyText = 'Backout Plan\nRevert\nIf your organization\'s card needs other fields, I can update it.';
    expect(readReplySections(replyText, SECTIONS).backout).toBe('Revert');
  });
});

describe('the follow-up', () => {
  it('asks only for the sections left out, by their markers', () => {
    const missingSections = listMissingSections({ summary: 'x' }, SECTIONS);
    const followUp = buildSectionsFollowUpPrompt(missingSections, false);
    expect(followUp).toContain('did not include PLAN, BACKOUT_PLAN');
    expect(followUp).toContain('PLAN: [text]');
    expect(followUp).not.toContain('SUMMARY: [text]');
  });

  it('says the reply could not be read when nothing was found', () => {
    expect(buildSectionsFollowUpPrompt(SECTIONS, true)).toMatch(/^Your last reply was not in the form I need/);
  });
});
