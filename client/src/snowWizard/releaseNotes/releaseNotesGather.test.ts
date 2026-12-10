// releaseNotesGather.test.ts — Proves the Wizard reads one release the way the Team Dashboard does: the project's
// items on that fixVersion, each filed under the Feature Jira says it delivers (defects through their linked story),
// counted done / in progress / to do by the delivered rule, and turned into the shared release-notes prompt input.

import { beforeEach, describe, expect, it } from 'vitest';

import { resolveWriteFieldId } from '../../services/jiraFieldMapping.ts';
import type { JiraIssue } from '../../types/jira.ts';
import { FEATURE_LINK_DEFAULT_FIELD } from '../../utils/featureLink.ts';
import {
  buildReleaseItemFields, buildReleaseItemsJql, calculateDaysLeft, gatherReleaseNotes, RELEASE_NOTES_READ_LIMIT, type JiraRequest,
} from './releaseNotesGather.ts';

const NOW = new Date('2026-12-10T12:00:00');
const VERSION = { id: '501', name: '2026.12.17', releaseDate: '2026-12-17', pageTitle: '2026Dec17' };

function buildIssue(issueKey: string, statusName: string, categoryKey: string, extraFields: Record<string, unknown> = {}): JiraIssue {
  return {
    id: issueKey,
    key: issueKey,
    fields: {
      summary: `${issueKey} summary`,
      status: { name: statusName, statusCategory: { key: categoryKey } },
      assignee: { displayName: 'Dana Dev' },
      priority: { name: 'High' },
      issuetype: { name: 'Story' },
      description: 'What it does',
      ...extraFields,
    },
  } as unknown as JiraIssue;
}

/** A fake Jira answering by which search it is asked: the release, linked issues, or Feature summaries. */
function buildFakeJira(releaseIssues: JiraIssue[], linkedIssues: JiraIssue[], featureSummaries: Record<string, string>, total?: number) {
  const requestedPaths: string[] = [];
  const request: JiraRequest = async (path) => {
    requestedPaths.push(path);
    const jql = decodeURIComponent(new URL(`https://jira.example${path}`).searchParams.get('jql') ?? '');
    if (jql.startsWith('project =')) return { issues: releaseIssues, total: total ?? releaseIssues.length };
    if (path.includes('&fields=summary') && !path.includes('issuelinks')) {
      return { issues: Object.entries(featureSummaries).map(([key, summary]) => ({ key, fields: { summary } })) };
    }
    return { issues: linkedIssues };
  };
  return { request, requestedPaths };
}

describe('releaseNotesGather', () => {
  beforeEach(() => localStorage.clear());

  it('asks Jira for the project items on the chosen fixVersion', () => {
    expect(buildReleaseItemsJql('ENCUC', '2026.12.17')).toBe('project = "ENCUC" AND fixVersion = "2026.12.17" ORDER BY updated DESC');
  });

  it('reads the acceptance-criteria and Feature-link fields this Jira uses', () => {
    const acceptanceCriteriaFieldId = resolveWriteFieldId('acFieldId', localStorage);
    const fields = buildReleaseItemFields(FEATURE_LINK_DEFAULT_FIELD, acceptanceCriteriaFieldId).split(',');
    expect(fields).toEqual(expect.arrayContaining(['summary', 'description', 'issuelinks', acceptanceCriteriaFieldId, FEATURE_LINK_DEFAULT_FIELD]));
  });

  it('counts days left to the release, and none for an undated release', () => {
    expect(calculateDaysLeft('2026-12-17', NOW)).toBe(7);
    expect(calculateDaysLeft(null, NOW)).toBeNull();
  });

  it('files each item under its Feature, Features first and unattributed work last', async () => {
    const releaseIssues = [
      buildIssue('ENCUC-3', 'Open', 'new'),
      buildIssue('ENCUC-1', 'Ready for QA', 'indeterminate', { [FEATURE_LINK_DEFAULT_FIELD]: 'DENP-9' }),
      buildIssue('ENCUC-2', 'In Progress', 'indeterminate', { [FEATURE_LINK_DEFAULT_FIELD]: 'DENP-9' }),
    ];
    const { request } = buildFakeJira(releaseIssues, [], { 'DENP-9': 'Online enrollment' });

    const gathered = await gatherReleaseNotes('ENCUC', VERSION, FEATURE_LINK_DEFAULT_FIELD, request, NOW);

    expect(gathered.promptInput.issues.map((issue) => issue.issueKey)).toEqual(['ENCUC-1', 'ENCUC-2', 'ENCUC-3']);
    expect(gathered.featureKeyByIssueKey.get('ENCUC-1')).toBe('DENP-9');
    expect(gathered.featureKeyByIssueKey.get('ENCUC-3')).toBeNull();
    expect(gathered.promptInput.issues[0]).toMatchObject({ featureKey: 'DENP-9', featureSummary: 'Online enrollment', assigneeName: 'Dana Dev' });
    expect(gathered.featureSummaryByKey.get('DENP-9')).toBe('Online enrollment');
  });

  it('counts progress by the delivered rule and fills the release header', async () => {
    const releaseIssues = [
      buildIssue('ENCUC-1', 'Ready for QA', 'indeterminate'),
      buildIssue('ENCUC-2', 'Done', 'done'),
      buildIssue('ENCUC-3', 'In Progress', 'indeterminate'),
      buildIssue('ENCUC-4', 'Open', 'new'),
    ];
    const { request } = buildFakeJira(releaseIssues, [], {});

    const { promptInput } = await gatherReleaseNotes('ENCUC', VERSION, FEATURE_LINK_DEFAULT_FIELD, request, NOW);

    expect(promptInput).toMatchObject({
      projectKey: 'ENCUC', releaseName: '2026.12.17', releaseDate: '2026-12-17', daysLeft: 7,
      doneCount: 2, progressCount: 1, todoCount: 1, completionPercentage: 50,
    });
  });

  it('places a defect under the Feature of the story it is linked to', async () => {
    const defect = buildIssue('ENCUC-7', 'Open', 'new', {
      issuetype: { name: 'Defect' },
      issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'ENCUC-1' } }],
    });
    const linkedStory = buildIssue('ENCUC-1', 'Done', 'done', { [FEATURE_LINK_DEFAULT_FIELD]: 'DENP-9' });
    const { request } = buildFakeJira([defect], [linkedStory], { 'DENP-9': 'Online enrollment' });

    const gathered = await gatherReleaseNotes('ENCUC', VERSION, FEATURE_LINK_DEFAULT_FIELD, request, NOW);

    expect(gathered.featureKeyByIssueKey.get('ENCUC-7')).toBe('DENP-9');
    expect(gathered.featureAttributionByIssueKey.get('ENCUC-7')?.viaPrecedence).not.toBeNull();
  });

  it('reads up to the limit and reports how many the release really holds', async () => {
    const { request, requestedPaths } = buildFakeJira([buildIssue('ENCUC-1', 'Open', 'new')], [], {}, 140);

    const gathered = await gatherReleaseNotes('ENCUC', VERSION, FEATURE_LINK_DEFAULT_FIELD, request, NOW);

    expect(requestedPaths[0]).toContain(`maxResults=${RELEASE_NOTES_READ_LIMIT}`);
    expect(gathered.totalIssueCount).toBe(140);
  });

  it('keeps the grouping when the Feature summaries cannot be read', async () => {
    const releaseIssues = [buildIssue('ENCUC-1', 'Done', 'done', { [FEATURE_LINK_DEFAULT_FIELD]: 'DENP-9' })];
    const request: JiraRequest = async (path) => {
      if (path.includes('project%20%3D')) return { issues: releaseIssues };
      throw new Error('Jira did not answer');
    };

    const gathered = await gatherReleaseNotes('ENCUC', VERSION, FEATURE_LINK_DEFAULT_FIELD, request, NOW);

    expect(gathered.featureKeyByIssueKey.get('ENCUC-1')).toBe('DENP-9');
    expect(gathered.featureSummaryByKey.size).toBe(0);
  });
});
