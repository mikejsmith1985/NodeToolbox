// releaseAccount.test.ts — Proves the release account reads the user's changes over the right window, keeps only the
// ones about the topic (however it is spelled), leaves out releases still in the future, and writes a readable report.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { snowFetchMock } = vi.hoisted(() => ({ snowFetchMock: vi.fn() }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: snowFetchMock }));

import {
  buildMyReleasesPath, buildReleasePostPrompt, calculateWindowStart, isChangeAboutTopic, isPlannedByWindowEnd,
  parseReleaseChange, parseTopicTerms, readReleaseAccount, renderReleaseAccount, type ReleaseChange,
} from './releaseAccount.ts';

const NOW = new Date(2026, 11, 7, 14, 0, 0);

function buildChange(overrides: Partial<ReleaseChange> = {}): ReleaseChange {
  return {
    number: 'CHG0001', shortDescription: 'Deploy ESI Recon 2.4', stateLabel: 'Closed', plannedStart: '2026-10-01 20:00:00',
    plannedEnd: '2026-10-01 22:00:00', plannedStartValue: '2026-10-02 01:00:00', closedAt: '2026-10-02 08:00:00',
    closeCode: 'Successful', configurationItem: 'ESI Recon Service', businessService: '', assignmentGroup: 'Recon Team',
    description: 'Adds nightly matching.', justification: 'Fewer manual fixes.', implementationPlan: '', testPlan: 'Regression suite.',
    closeNotes: 'Went smoothly.', ...overrides,
  };
}

function wrap(displayValue: string, storedValue = displayValue) {
  return { display_value: displayValue, value: storedValue };
}

describe('the read window', () => {
  it('starts at midnight three calendar months back', () => {
    expect(calculateWindowStart(NOW)).toEqual(new Date(2026, 8, 7));
  });

  it('asks ServiceNow for the signed-in user\'s changes planned from that day, oldest first', () => {
    const decodedPath = decodeURIComponent(buildMyReleasesPath(new Date(2026, 8, 7)));
    expect(decodedPath).toContain('assigned_to=javascript:gs.getUserID()');
    expect(decodedPath).toContain("start_date>=javascript:gs.dateGenerate('2026-09-07','00:00:00')");
    expect(decodedPath).toContain('^ORDERBYstart_date');
    expect(decodedPath).toContain('sysparm_display_value=all');
  });

  it('leaves out changes still planned for the future, but keeps one with no date', () => {
    expect(isPlannedByWindowEnd(buildChange({ plannedStartValue: '2026-12-20 01:00:00' }), NOW)).toBe(false);
    expect(isPlannedByWindowEnd(buildChange(), NOW)).toBe(true);
    expect(isPlannedByWindowEnd(buildChange({ plannedStartValue: '' }), NOW)).toBe(true);
  });
});

describe('topic matching', () => {
  it('reads comma- or line-separated words and drops blanks', () => {
    expect(parseTopicTerms('ESI recon, , Recon Service\n')).toEqual(['ESI recon', 'Recon Service']);
  });

  it('ignores capitals, spaces and dashes', () => {
    for (const title of ['esi-recon hotfix', 'ESIRecon job', 'ESI  Reconciliation upgrade']) {
      expect(isChangeAboutTopic(buildChange({ shortDescription: title, configurationItem: '' }), ['ESI recon'])).toBe(true);
    }
  });

  it('finds the topic in the description or the CI, and nothing when it is absent', () => {
    expect(isChangeAboutTopic(buildChange({ shortDescription: 'Patch', description: 'For ESI recon' , configurationItem: '' }), ['ESI recon'])).toBe(true);
    expect(isChangeAboutTopic(buildChange({ shortDescription: 'Patch' }), ['ESI recon'])).toBe(true);
    const unrelatedChange = buildChange({ shortDescription: 'Payroll patch', description: 'Payroll', configurationItem: 'Payroll', closeNotes: '', justification: '', testPlan: '' });
    expect(isChangeAboutTopic(unrelatedChange, ['ESI recon'])).toBe(false);
  });
});

describe('readReleaseAccount', () => {
  beforeEach(() => { snowFetchMock.mockReset(); });

  it('keeps only the changes about the topic and planned by today', async () => {
    snowFetchMock.mockResolvedValue({ result: [
      { number: wrap('CHG1'), short_description: wrap('ESI Recon release'), start_date: wrap('2026-10-01 20:00:00', '2026-10-02 01:00:00') },
      { number: wrap('CHG2'), short_description: wrap('Payroll release'), start_date: wrap('2026-10-05 20:00:00', '2026-10-06 01:00:00') },
      { number: wrap('CHG3'), short_description: wrap('ESI recon next week'), start_date: wrap('2026-12-20 20:00:00', '2026-12-21 01:00:00') },
    ] });

    const accountRead = await readReleaseAccount(['ESI recon'], NOW);

    expect(accountRead.allChanges.map((change) => change.number)).toEqual(['CHG1', 'CHG2']);
    expect(accountRead.matchingChanges.map((change) => change.number)).toEqual(['CHG1']);
  });

  it('passes on a failed read', async () => {
    snowFetchMock.mockRejectedValue(new Error('401'));
    await expect(readReleaseAccount(['ESI recon'], NOW)).rejects.toThrow('401');
  });
});

describe('the account', () => {
  it('reads a ServiceNow record into plain text', () => {
    const change = parseReleaseChange({ number: wrap('CHG9'), description: wrap('<p>Line one</p>'), cmdb_ci: wrap('ESI Recon', 'abc') });
    expect(change.number).toBe('CHG9');
    expect(change.description).toContain('Line one');
    expect(change.configurationItem).toBe('ESI Recon');
  });

  it('writes a headline, an at-a-glance list and the details of each release', () => {
    const accountText = renderReleaseAccount({ windowStart: new Date(2026, 8, 7), windowEnd: NOW, allChanges: [buildChange()], matchingChanges: [buildChange()] }, ['ESI recon']);
    expect(accountText).toContain('# ESI recon releases');
    expect(accountText).toContain('**1 release** delivered');
    expect(accountText).toContain('CHG0001: Deploy ESI Recon 2.4');
    expect(accountText).toContain('- **Outcome:** Closed — Successful');
    expect(accountText).toContain('- **How it was tested:** Regression suite.');
  });

  it('says plainly when nothing matched', () => {
    const accountText = renderReleaseAccount({ windowStart: new Date(2026, 8, 7), windowEnd: NOW, allChanges: [], matchingChanges: [] }, ['ESI recon']);
    expect(accountText).toContain('No changes assigned to you in this period mention ESI recon.');
  });

  it('trims very long text so the report stays readable', () => {
    const accountText = renderReleaseAccount({ windowStart: NOW, windowEnd: NOW, allChanges: [], matchingChanges: [buildChange({ description: 'word '.repeat(400) })] }, ['ESI recon']);
    expect(accountText).toContain('…');
  });

  it('builds a Copilot prompt that carries the account and forbids invented facts', () => {
    const promptText = buildReleasePostPrompt('ACCOUNT BODY', ['ESI recon']);
    expect(promptText).toContain('ACCOUNT BODY');
    expect(promptText).toContain('Do not invent');
  });
});
