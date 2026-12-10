// releaseNotesGather.ts — Reads one Jira release (a fixVersion of one project) for the SNow Wizard's "Write release
// notes" job, and turns it into the same prompt input the Team Dashboard's Releases tab sends to Copilot.
//
// Framework-first: nothing about release notes is re-invented here. The prompt, the reply form, the Feature grouping
// and the email-ready table all come from the Team Dashboard's own modules; Feature attribution is the Roll-Up Board's
// precedence chain (resolveReleaseFeatureAttribution); the release list is the Release Doc tab's own version reader.
// This module only does what the Team Dashboard does inline in its 6,800-line view — fetch the release's issues and
// count them — so the Wizard can do it without mounting that view.

import { resolveWriteFieldId } from '../../services/jiraFieldMapping.ts';
import type { JiraIssue } from '../../types/jira.ts';
import { featureLinkCandidateFieldIds } from '../../utils/featureLink.ts';
import { escapeJqlValue } from '../../utils/jqlValue.ts';
import { isDeliveredIssue } from '../../utils/workflowDelivery.ts';
import type { ReleaseAiAssistPromptInput, ReleaseAiAssistPromptIssue } from '../../views/SprintDashboard/hooks/releaseAiAssistNotes.ts';
import {
  buildLinkedIssueFields, resolveReleaseFeatureAttribution, type FeatureAttribution,
} from '../../views/SprintDashboard/hooks/releaseFeatureAttribution.ts';
import type { ReleaseVersionOption } from '../../views/SprintDashboard/releaseDocument/releaseDocumentJira.ts';

// ── Constants ──

/** Reads one Jira path and hands back its JSON. Injected so the gathering is testable without Jira. */
export type JiraRequest = (path: string) => Promise<unknown>;

/** How many of a release's issues are read. Twice the Team Dashboard's 50, and the job warns when a release has more. */
export const RELEASE_NOTES_READ_LIMIT = 100;

/** The fields every release item is read with; the Feature-link and AC fields are added because they are configurable. */
const RELEASE_ITEM_BASE_FIELDS = ['summary', 'status', 'assignee', 'priority', 'issuetype', 'description', 'parent', 'issuelinks'];

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** Sorts after every real Feature key, so items with no Feature come last in the prompt. */
const NO_FEATURE_SORT_KEY = '￿';

// ── Types ──

/** One release read from Jira, ready for the prompt and for grouping the pasted reply. */
export interface GatheredRelease {
  promptInput: ReleaseAiAssistPromptInput;
  /** Which Feature each item delivers, from Jira's own links. Null for work nothing could be filed under. */
  featureKeyByIssueKey: Map<string, string | null>;
  /** How each item's Feature was reached, so a placement through a linked story can say so. */
  featureAttributionByIssueKey: Map<string, FeatureAttribution>;
  featureSummaryByKey: Map<string, string>;
  /** How many issues Jira holds for the release; more than were read when the release is past the read limit. */
  totalIssueCount: number;
}

interface JiraSearchResponse {
  issues?: JiraIssue[];
  total?: number;
}

// ── Reading Jira ──

/** The JQL for one release: the project's issues carrying that fixVersion, newest change first. */
export function buildReleaseItemsJql(projectKey: string, versionName: string): string {
  return `project = "${escapeJqlValue(projectKey)}" AND fixVersion = "${escapeJqlValue(versionName)}" ORDER BY updated DESC`;
}

/** The fields one release item is read with, including whichever fields this Jira uses for Feature link and AC. */
export function buildReleaseItemFields(featureLinkFieldId: string, acceptanceCriteriaFieldId: string): string {
  return [...RELEASE_ITEM_BASE_FIELDS, acceptanceCriteriaFieldId, ...featureLinkCandidateFieldIds(featureLinkFieldId)].join(',');
}

function buildKeyListJql(issueKeys: readonly string[]): string {
  return `key in (${issueKeys.map((issueKey) => `"${escapeJqlValue(issueKey)}"`).join(',')})`;
}

async function searchIssues(request: JiraRequest, jql: string, maxResults: number, fields: string): Promise<JiraSearchResponse> {
  const searchPath = `/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=${maxResults}&fields=${fields}`;
  return ((await request(searchPath)) ?? {}) as JiraSearchResponse;
}

/**
 * The summaries of the Features the release's items were filed under, in one request. A failure loses only the
 * summaries — the headings then show the bare key — never the grouping, which came from the items themselves.
 */
async function readFeatureSummaries(request: JiraRequest, featureKeyByIssueKey: ReadonlyMap<string, string | null>): Promise<Map<string, string>> {
  const featureKeys = [...new Set([...featureKeyByIssueKey.values()].filter((key): key is string => key !== null))];
  if (featureKeys.length === 0) return new Map();
  try {
    const featureResponse = await searchIssues(request, buildKeyListJql(featureKeys), featureKeys.length, 'summary');
    return new Map((featureResponse.issues ?? []).map((issue) => [issue.key, issue.fields.summary ?? '']));
  } catch {
    return new Map();
  }
}

// ── Building the prompt input ──

/** Done follows the ART delivered rule (Ready for QA or later), exactly as the Team Dashboard counts it. */
function countItemsByProgress(issues: readonly JiraIssue[]): { doneCount: number; progressCount: number; todoCount: number } {
  let doneCount = 0;
  let progressCount = 0;
  let todoCount = 0;
  issues.forEach((issue) => {
    if (isDeliveredIssue(issue)) doneCount++;
    else if (issue.fields.status.statusCategory.key === 'indeterminate') progressCount++;
    else todoCount++;
  });
  return { doneCount, progressCount, todoCount };
}

/** Whole days from now to the release date (noon, so a time zone never moves it a day); null when undated. */
export function calculateDaysLeft(releaseDate: string | null, now: Date): number | null {
  if (!releaseDate) return null;
  return Math.ceil((new Date(`${releaseDate}T12:00:00`).getTime() - now.getTime()) / MILLISECONDS_PER_DAY);
}

function buildPromptIssue(
  issue: JiraIssue,
  acceptanceCriteriaFieldId: string,
  featureKey: string | null,
  featureSummaryByKey: ReadonlyMap<string, string>,
): ReleaseAiAssistPromptIssue {
  return {
    issueKey: issue.key,
    summary: issue.fields.summary,
    statusName: issue.fields.status?.name ?? 'Unknown',
    assigneeName: issue.fields.assignee?.displayName ?? null,
    priorityName: issue.fields.priority?.name ?? null,
    issueTypeName: issue.fields.issuetype?.name ?? null,
    description: issue.fields.description,
    acceptanceCriteria: (issue.fields as unknown as Record<string, unknown>)[acceptanceCriteriaFieldId],
    featureKey,
    featureSummary: featureKey === null ? '' : featureSummaryByKey.get(featureKey) ?? '',
  };
}

/** Orders the items by Feature so one Feature's work reads together in the prompt; unattributed work goes last. */
function sortByFeature(issues: readonly JiraIssue[], featureKeyByIssueKey: ReadonlyMap<string, string | null>): JiraIssue[] {
  const readSortKey = (issue: JiraIssue) => featureKeyByIssueKey.get(issue.key) ?? NO_FEATURE_SORT_KEY;
  return [...issues].sort((leftIssue, rightIssue) => readSortKey(leftIssue).localeCompare(readSortKey(rightIssue)));
}

// ── Entry point ──

/**
 * Reads one release from Jira and builds its release-notes prompt input. Which Feature each item delivers is settled
 * here from Jira's links — never asked of the assistant — so the notes can never misfile work.
 */
export async function gatherReleaseNotes(
  projectKey: string,
  version: ReleaseVersionOption,
  featureLinkFieldId: string,
  request: JiraRequest,
  now: Date,
): Promise<GatheredRelease> {
  const acceptanceCriteriaFieldId = resolveWriteFieldId('acFieldId', localStorage);
  const searchResponse = await searchIssues(
    request, buildReleaseItemsJql(projectKey, version.name), RELEASE_NOTES_READ_LIMIT,
    buildReleaseItemFields(featureLinkFieldId, acceptanceCriteriaFieldId),
  );
  const issues = searchResponse.issues ?? [];
  const fetchIssuesByKeys = async (issueKeys: readonly string[]) => (
    await searchIssues(request, buildKeyListJql(issueKeys), issueKeys.length, buildLinkedIssueFields(featureLinkFieldId))
  ).issues ?? [];
  const featureAttributionByIssueKey = await resolveReleaseFeatureAttribution(issues, featureLinkFieldId, fetchIssuesByKeys);
  const featureKeyByIssueKey = new Map([...featureAttributionByIssueKey].map(([issueKey, attribution]) => [issueKey, attribution.featureKey]));
  const featureSummaryByKey = await readFeatureSummaries(request, featureKeyByIssueKey);
  const { doneCount, progressCount, todoCount } = countItemsByProgress(issues);
  return {
    promptInput: {
      projectKey,
      releaseName: version.name,
      releaseDate: version.releaseDate,
      daysLeft: calculateDaysLeft(version.releaseDate, now),
      completionPercentage: issues.length === 0 ? 0 : Math.round((doneCount / issues.length) * 100),
      doneCount,
      progressCount,
      todoCount,
      issues: sortByFeature(issues, featureKeyByIssueKey)
        .map((issue) => buildPromptIssue(issue, acceptanceCriteriaFieldId, featureKeyByIssueKey.get(issue.key) ?? null, featureSummaryByKey)),
    },
    featureKeyByIssueKey,
    featureAttributionByIssueKey,
    featureSummaryByKey,
    totalIssueCount: Math.max(searchResponse.total ?? issues.length, issues.length),
  };
}
