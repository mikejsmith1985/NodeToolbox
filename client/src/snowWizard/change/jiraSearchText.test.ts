// jiraSearchText.test.ts — Proves the "By search" box catches bracket and quote mistakes before Jira does, turns key
// lists and search links into searches, and words Jira's refusal plainly.

import { describe, expect, it } from 'vitest';

import { describeSearchFailure, prepareJiraSearch } from './jiraSearchText.ts';

describe('prepareJiraSearch', () => {
  it('sends a well-formed search as typed, trimmed', () => {
    expect(prepareJiraSearch('  project = ABC AND (labels = a OR labels = b)  ')).toEqual({ jql: 'project = ABC AND (labels = a OR labels = b)', problem: null });
  });

  it('refuses a bracket that is never closed', () => {
    expect(prepareJiraSearch('project = ABC AND (labels = a OR labels = b').problem).toMatch(/never closes/);
  });

  it('refuses a bracket that was never opened', () => {
    expect(prepareJiraSearch('project = ABC AND labels = a) ORDER BY key').problem).toMatch(/never opened/);
  });

  it('refuses a quote that is never finished', () => {
    expect(prepareJiraSearch('fixVersion = "Release 12').problem).toMatch(/never finishes/);
  });

  it('ignores brackets inside quoted text', () => {
    expect(prepareJiraSearch('summary ~ "fix (part 1"').problem).toBeNull();
  });

  it('straightens curly quotes pasted from Outlook or Teams', () => {
    expect(prepareJiraSearch('fixVersion = \u201CRelease 12\u201D').jql).toBe('fixVersion = "Release 12"');
  });

  it('turns a list of keys into a key search', () => {
    expect(prepareJiraSearch('abc-1, ABC-2\nDEF-30 abc-1').jql).toBe('key in (ABC-1, ABC-2, DEF-30)');
  });

  it('takes the search out of a pasted Jira search link', () => {
    const link = `https://jira.example.com/issues/?jql=${encodeURIComponent('project = ABC AND labels = x')}`;
    expect(prepareJiraSearch(link).jql).toBe('project = ABC AND labels = x');
  });

  it('asks for something when the box is empty', () => {
    expect(prepareJiraSearch('   ').problem).toMatch(/first/);
  });
});

describe('describeSearchFailure', () => {
  it('keeps only Jira\'s reason for a search it could not read', () => {
    const fetchError = 'Jira GET /rest/api/2/search?jql=project%20%3D%20ABC%20)&maxResults=100 failed: 400 — Error in the JQL Query: The character \')\' is a reserved JQL character.';
    expect(describeSearchFailure(fetchError)).toBe('Jira could not read that search. The character \')\' is a reserved JQL character.');
  });

  it('names other refusals by their status', () => {
    expect(describeSearchFailure('Jira GET /rest/api/2/search?jql=x failed: 401')).toBe('Jira refused the search (401).');
  });

  it('leaves any other message as it is', () => {
    expect(describeSearchFailure('Jira did not answer: timeout')).toBe('Jira did not answer: timeout');
  });
});
