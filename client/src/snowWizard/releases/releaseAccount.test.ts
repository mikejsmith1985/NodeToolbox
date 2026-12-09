// releaseAccount.test.ts — Proves the release account reads changes over the chosen period (the user's own or
// anyone's), keeps only the ones matching the search (however a word is spelled), leaves out words and cancelled
// changes when asked, and writes a readable report.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { snowFetchMock } = vi.hoisted(() => ({ snowFetchMock: vi.fn() }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: snowFetchMock }));

import {
  buildReleasePostPrompt, buildReleaseSearchPath, calculateWindowStart, describeSearchProblem, formatDateOnly,
  isChangeAboutTopic, isChangeMatchingSearch, parseDateOnly, parseReleaseChange, parseTopicTerms, readReleaseAccount,
  renderReleaseAccount, type ReleaseChange, type ReleaseSearchCriteria,
} from './releaseAccount.ts';

const NOW = new Date(2026, 11, 7, 14, 0, 0);
const WINDOW_START = new Date(2026, 8, 7);

function buildChange(overrides: Partial<ReleaseChange> = {}): ReleaseChange {
  return {
    number: 'CHG0001', shortDescription: 'Deploy ESI Recon 2.4', stateLabel: 'Closed', plannedStart: '2026-10-01 20:00:00',
    plannedEnd: '2026-10-01 22:00:00', plannedStartValue: '2026-10-02 01:00:00', closedAt: '2026-10-02 08:00:00',
    closeCode: 'Successful', configurationItem: 'ESI Recon Service', businessService: '', assignmentGroup: 'Recon Team',
    description: 'Adds nightly matching.', justification: 'Fewer manual fixes.', implementationPlan: '', testPlan: 'Regression suite.',
    closeNotes: 'Went smoothly.', ...overrides,
  };
}

function buildCriteria(overrides: Partial<ReleaseSearchCriteria> = {}): ReleaseSearchCriteria {
  return { includeTerms: ['ESI recon'], excludeTerms: [], scope: 'mine', shouldSkipCancelled: false, windowStart: WINDOW_START, windowEnd: NOW, ...overrides };
}

function wrap(displayValue: string, storedValue = displayValue) {
  return { display_value: displayValue, value: storedValue };
}

describe('the period', () => {
  it('starts at midnight the chosen number of calendar months back', () => {
    expect(calculateWindowStart(NOW)).toEqual(new Date(2026, 8, 7));
    expect(calculateWindowStart(NOW, 12)).toEqual(new Date(2025, 11, 7));
  });

  it('reads and writes date-picker dates as local calendar days, refusing impossible ones', () => {
    expect(parseDateOnly('2026-02-03')).toEqual(new Date(2026, 1, 3));
    expect(parseDateOnly('2026-02-31')).toBeNull();
    expect(parseDateOnly('')).toBeNull();
    expect(formatDateOnly(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('refuses a "from" date after the "to" date', () => {
    expect(describeSearchProblem(buildCriteria({ windowStart: NOW, windowEnd: WINDOW_START }))).toContain('after');
    expect(describeSearchProblem(buildCriteria())).toBeNull();
  });
});

describe('the ServiceNow read', () => {
  it('asks for the signed-in user\'s changes planned within the whole period, oldest first', () => {
    const decodedPath = decodeURIComponent(buildReleaseSearchPath(buildCriteria()));
    expect(decodedPath).toContain('assigned_to=javascript:gs.getUserID()');
    expect(decodedPath).toContain("start_date>=javascript:gs.dateGenerate('2026-09-07','00:00:00')");
    expect(decodedPath).toContain("start_date<=javascript:gs.dateGenerate('2026-12-07','23:59:59')");
    expect(decodedPath).toContain('^ORDERBYstart_date');
    expect(decodedPath).not.toContain('LIKE');
  });

  it('for anyone\'s changes, drops the user filter and narrows by every word on the server', () => {
    const decodedPath = decodeURIComponent(buildReleaseSearchPath(buildCriteria({ scope: 'anyone', includeTerms: ['ESI recon', 'Fac^ets'] })));
    expect(decodedPath).not.toContain('assigned_to');
    expect(decodedPath).toContain('short_descriptionLIKEESI recon^ORdescriptionLIKEESI recon^ORjustificationLIKEESI recon');
    expect(decodedPath).toContain('^ORshort_descriptionLIKEFac ets');
  });

  it('will not read anyone\'s changes without a search word', () => {
    expect(describeSearchProblem(buildCriteria({ scope: 'anyone', includeTerms: [] }))).toContain('search word');
  });
});

describe('matching', () => {
  it('reads comma- or line-separated words and drops blanks', () => {
    expect(parseTopicTerms('ESI recon, , Recon Service\n')).toEqual(['ESI recon', 'Recon Service']);
  });

  it('ignores capitals, spaces and dashes', () => {
    for (const title of ['esi-recon hotfix', 'ESIRecon job', 'ESI  Reconciliation upgrade']) {
      expect(isChangeAboutTopic(buildChange({ shortDescription: title, configurationItem: '' }), ['ESI recon'])).toBe(true);
    }
  });

  it('finds the words in the description or the CI, and nothing when they are absent', () => {
    expect(isChangeAboutTopic(buildChange({ shortDescription: 'Patch', description: 'For ESI recon', configurationItem: '' }), ['ESI recon'])).toBe(true);
    const unrelatedChange = buildChange({ shortDescription: 'Payroll patch', description: 'Payroll', configurationItem: 'Payroll', closeNotes: '', justification: '', testPlan: '' });
    expect(isChangeAboutTopic(unrelatedChange, ['ESI recon'])).toBe(false);
  });

  it('keeps every change when there are no search words', () => {
    expect(isChangeMatchingSearch(buildChange({ shortDescription: 'Payroll', configurationItem: '' }), buildCriteria({ includeTerms: [] }))).toBe(true);
  });

  it('leaves out a change mentioning a word to leave out', () => {
    expect(isChangeMatchingSearch(buildChange(), buildCriteria({ excludeTerms: ['nightly'] }))).toBe(false);
    expect(isChangeMatchingSearch(buildChange(), buildCriteria({ excludeTerms: ['payroll'] }))).toBe(true);
  });

  it('leaves out cancelled changes only when asked', () => {
    const cancelledChange = buildChange({ stateLabel: 'Canceled' });
    expect(isChangeMatchingSearch(cancelledChange, buildCriteria({ shouldSkipCancelled: true }))).toBe(false);
    expect(isChangeMatchingSearch(cancelledChange, buildCriteria())).toBe(true);
  });
});

describe('readReleaseAccount', () => {
  beforeEach(() => { snowFetchMock.mockReset(); });

  it('keeps only the changes matching the search, and reports the period it read', async () => {
    snowFetchMock.mockResolvedValue({ result: [
      { number: wrap('CHG1'), short_description: wrap('ESI Recon release'), state: wrap('Closed') },
      { number: wrap('CHG2'), short_description: wrap('Payroll release'), state: wrap('Closed') },
      { number: wrap('CHG3'), short_description: wrap('ESI recon retry'), state: wrap('Canceled') },
    ] });

    const accountRead = await readReleaseAccount(buildCriteria({ shouldSkipCancelled: true }));

    expect(accountRead.allChanges.map((change) => change.number)).toEqual(['CHG1', 'CHG2', 'CHG3']);
    expect(accountRead.matchingChanges.map((change) => change.number)).toEqual(['CHG1']);
    expect(accountRead.windowStart).toBe(WINDOW_START);
    expect(accountRead.windowEnd).toBe(NOW);
  });

  it('passes on a failed read', async () => {
    snowFetchMock.mockRejectedValue(new Error('401'));
    await expect(readReleaseAccount(buildCriteria())).rejects.toThrow('401');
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
    const accountText = renderReleaseAccount({ windowStart: WINDOW_START, windowEnd: NOW, allChanges: [buildChange()], matchingChanges: [buildChange()] }, ['ESI recon']);
    expect(accountText).toContain('# ESI recon releases');
    expect(accountText).toContain('September 7, 2026 to December 7, 2026');
    expect(accountText).toContain('**1 release** delivered');
    expect(accountText).toContain('CHG0001: Deploy ESI Recon 2.4');
    expect(accountText).toContain('- **Outcome:** Closed — Successful');
    expect(accountText).toContain('- **How it was tested:** Regression suite.');
  });

  it('titles a search with no words plainly, and says so when nothing matched', () => {
    const emptyRead = { windowStart: WINDOW_START, windowEnd: NOW, allChanges: [], matchingChanges: [] };
    expect(renderReleaseAccount(emptyRead, [])).toContain('# Releases');
    expect(renderReleaseAccount(emptyRead, ['ESI recon'])).toContain('No changes in this period that mention ESI recon were found.');
  });

  it('trims very long text so the report stays readable', () => {
    const accountText = renderReleaseAccount({ windowStart: NOW, windowEnd: NOW, allChanges: [], matchingChanges: [buildChange({ description: 'word '.repeat(400) })] }, ['ESI recon']);
    expect(accountText).toContain('…');
  });

  it('builds a Copilot prompt that carries the account and period, and forbids invented facts', () => {
    const promptText = buildReleasePostPrompt('ACCOUNT BODY', ['ESI recon'], 'January 1, 2026 to March 31, 2026');
    expect(promptText).toContain('ACCOUNT BODY');
    expect(promptText).toContain('ESI recon releases delivered from January 1, 2026 to March 31, 2026');
    expect(promptText).toContain('Do not invent');
  });
});
