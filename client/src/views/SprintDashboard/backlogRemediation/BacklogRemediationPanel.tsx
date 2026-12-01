// BacklogRemediationPanel.tsx — The per-team, persistent Backlog Remediation panel on the Team Dashboard.
//
// This is the actionable Aging cleanup triage, relocated so each team keeps its own resumable queue. It reuses
// the shared AI copy-prompt/paste-reply shell (ReportAiPanel, which self-gates on AI Assist), the shared enriched
// backlog fetch, the triage prompt/parse, and the grouped actionable table. What is new here is that verdicts and
// decisions live in a per-team persisted store, so reopening the panel resumes the prior state with no re-run.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AgeBadge } from '../../../components/IssueMeta/AgeBadge.tsx';
import { AssigneeAvatar } from '../../../components/IssueMeta/AssigneeAvatar.tsx';
import { IssueTypeIcon } from '../../../components/IssueMeta/IssueTypeIcon.tsx';
import { PriorityBadge } from '../../../components/IssueMeta/PriorityBadge.tsx';
import { StatusChip } from '../../../components/IssueMeta/StatusChip.tsx';
import type { ChipTone } from '../../../components/IssueMeta/issueMetaVocabulary.ts';
import { useQuickLookupStore } from '../../../components/QuickIssueLookup/quickLookupStore.ts';
import { useConnectionStore } from '../../../store/connectionStore.ts';
import type { JiraIssue } from '../../../types/jira.ts';
import { readAcceptanceCriteriaText } from '../../../utils/acceptanceCriteria.ts';
import { buildJiraIssueNavigatorUrl } from '../../Hygiene/utils/buildHygieneJqlUrl.ts';
import { fetchAgingBacklog } from '../../ReportsHub/agingBacklogFetch.ts';
import { AgingBulkClosePanel } from '../../ReportsHub/AgingBulkClosePanel.tsx';
import { AgingTriageActionTable } from '../../ReportsHub/AgingTriageActionTable.tsx';
import { ReportAiPanel } from '../../ReportsHub/ReportAiPanel.tsx';
import {
  buildAgingTriageFollowUpPrompt,
  buildAgingTriagePrompt,
  findMissingTriageKeys,
  parseAgingTriageResponse,
  type AgingTriageIssue,
  type AgingTriageSuggestion,
} from '../../ReportsHub/agingTriage.ts';
import { buildTriageActionModel, type TriageFeatureGroup } from '../../ReportsHub/agingTriageActionModel.ts';
import styles from '../../ReportsHub/ReportsHubView.module.css';
import { useStandupRosterStore } from '../hooks/useStandupRosterStore.ts';
import { loadDashboardConfigFromStorage } from '../hooks/useDashboardConfig.ts';
import { classifyGroomingBucket, groupByGroomingBucket, type GroomingBucket } from './backlogGrooming.ts';
import { buildItemFingerprint, buildTeamAssigneeIds } from './remediationFingerprint.ts';
import { reconcile } from './remediationReconcile.ts';
import { resolveTeamScope } from './remediationScope.ts';
import type { ItemFingerprint, RemediationItem, RemediationStatus } from './remediationTypes.ts';
import { useBacklogRemediationStore } from './useBacklogRemediationStore.ts';
import groom from './BacklogRemediationPanel.module.css';

// How many days ahead a "Snooze" hides an item before it returns to the actionable queue.
const SNOOZE_DAYS = 14;

/**
 * The visual treatment for each grooming bucket — an icon and a semantic tone that colors the bucket
 * card's spine, its count pill, and the summary strip. The tones read the same as the IssueMeta chips
 * (spec 019 vocabulary): a "likely cancel" bucket is danger-red, "already done" is success-green, and so
 * on, so a groomer sees at a glance which buckets are safe to clear and which need a human's judgement.
 */
const BUCKET_PRESENTATION: Record<GroomingBucket, { tone: ChipTone; icon: string }> = {
  'ghost-done': { tone: 'success', icon: '✅' },
  'likely-cancel': { tone: 'danger', icon: '🗑️' },
  'never-started': { tone: 'warning', icon: '🌱' },
  'just-stale': { tone: 'neutral', icon: '🕰️' },
  'active': { tone: 'progress', icon: '⚡' },
};

/** Maps a chip tone to its CSS-module tone class, so a card can be tinted from the bucket's tone alone. */
const TONE_CLASS: Record<ChipTone, string> = {
  neutral: groom.toneNeutral,
  progress: groom.toneProgress,
  success: groom.toneSuccess,
  warning: groom.toneWarning,
  danger: groom.toneDanger,
};

/**
 * The most telling "how idle is it" measure for the age heat chip: days since any update, then time in
 * status, then age since creation — matching the grooming classifier's own staleness signal.
 */
function idleDaysOf(signals: AgingTriageIssue): number {
  return signals.daysSinceUpdate ?? signals.daysInStatus ?? signals.ageDays;
}

/** Returns today's date as YYYY-MM-DD; a small seam so the component reads the clock in exactly one place. */
function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Returns the YYYY-MM-DD date `days` ahead of today, for the snooze wake date. */
function isoDateDaysAhead(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Props: the active team profile identity and its project + PI scope (the storage-key inputs). */
export interface BacklogRemediationPanelProps {
  teamProfileId: string;
  projectKey: string;
  piName: string;
}

/** The item statuses that belong in the actionable queue (the table + the prompt work over these). */
function isActionable(item: RemediationItem): boolean {
  return item.status === 'pending';
}

/** Projects a queue item that already carries a verdict into the triage-action-model's suggestion shape. */
function toSuggestion(item: RemediationItem): AgingTriageSuggestion | null {
  return item.verdict === null ? null : { issueKey: item.issueKey, verdict: item.verdict, rationale: item.rationale };
}

/**
 * Renders one item's semantic chip row — type, priority, idle-age heat, status, and owner. Every chip is
 * driven from the item's own triage signals so it is NEVER blank, and it is sharpened by the freshly-fetched
 * Jira issue when present (the true status category key and the current assignee display name). This replaces
 * the earlier "Context unavailable" placeholder: the facts a groomer weighs are always on screen (spec 019).
 */
function RemediationMetaRow({ signals, issue, staleDaysThreshold }: {
  signals: AgingTriageIssue;
  issue: JiraIssue | undefined;
  staleDaysThreshold: number;
}): React.JSX.Element {
  // Prefer the fetched issue's live status + assignee (fresher than the captured signals); fall back to signals
  // so the chips are still shown before hydration or if the fetch never lands.
  const statusName = issue?.fields.status?.name ?? signals.status;
  const statusCategoryKey = issue?.fields.status?.statusCategory?.key;
  const assigneeName = issue?.fields.assignee?.displayName ?? signals.assignee;
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <IssueTypeIcon issueTypeName={signals.issueType} showLabel={false} />
      {signals.priority !== null && <PriorityBadge priorityName={signals.priority} />}
      <AgeBadge ageDays={idleDaysOf(signals)} staleDaysThreshold={staleDaysThreshold} />
      <StatusChip statusName={statusName} statusCategoryKey={statusCategoryKey} />
      <AssigneeAvatar displayName={assigneeName} />
    </span>
  );
}

/**
 * The Team Dashboard's Backlog Remediation panel. Renders nothing while AI Assist is locked (via ReportAiPanel).
 * On mount it points the store at this team's scope and loads any saved queue; a Refresh re-fetches the backlog
 * and reconciles it against saved decisions; ingesting a reply records verdicts on the pending items.
 */
export function BacklogRemediationPanel({ teamProfileId, projectKey, piName }: BacklogRemediationPanelProps): React.JSX.Element {
  const items = useBacklogRemediationStore((state) => state.items);
  const scopeOverrideJql = useBacklogRemediationStore((state) => state.scopeOverrideJql);
  const setScope = useBacklogRemediationStore((state) => state.setScope);
  const applyReconcile = useBacklogRemediationStore((state) => state.applyReconcile);
  const ingestVerdicts = useBacklogRemediationStore((state) => state.ingestVerdicts);
  const setScopeOverrideJql = useBacklogRemediationStore((state) => state.setScopeOverrideJql);
  const decide = useBacklogRemediationStore((state) => state.decide);
  const snooze = useBacklogRemediationStore((state) => state.snooze);
  const rosterMembers = useStandupRosterStore((state) => state.rosterMembers);
  const teamAssigneeIds = useMemo(() => buildTeamAssigneeIds(rosterMembers), [rosterMembers]);
  // Opening the app-wide F2 quick-lookup lets a groomer drill into any queued key without leaving the tab.
  const openQuickLookup = useQuickLookupStore((state) => state.open);
  // The Jira base URL from the live proxy status, for the per-bucket "open these keys in Jira" header links.
  const jiraBaseUrl = useConnectionStore((state) => state.proxyStatus?.jira?.baseUrl ?? null);

  // The full issue objects + AC field ids from the last fetch, for the table's inline detail. Empty on a pure
  // resume (no fetch yet) — the verdicts still render from the persisted queue.
  const [issuesByKey, setIssuesByKey] = useState<Map<string, JiraIssue>>(new Map());
  const [acceptanceCriteriaFieldIds, setAcceptanceCriteriaFieldIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  // A follow-up for the same Copilot chat when the reply was unreadable or left shown items out (GH #499).
  const [triageFollowUpPrompt, setTriageFollowUpPrompt] = useState('');
  // True while the on-load detail hydration is in flight — drives the per-item "Loading context…" note so no
  // action button is ever shown next to a blank context region (FR-016, FR-017).
  const [isHydratingDetails, setIsHydratingDetails] = useState(false);
  // The scope whose detail we have already hydrated (or refreshed), so the auto-hydration fires at most once per
  // scope and a manual Refresh is not immediately followed by a redundant fetch.
  const hydratedScopeRef = useRef<string | null>(null);

  // Point the store at this team's scope, which loads its saved queue.
  //
  // Nothing local is cleared here any more: SprintDashboardView keys this panel by scope, so a team
  // switch remounts it and every local value starts fresh. That is both simpler and more thorough —
  // the manual reset cleared three of the five, leaving a previous team's isLoading and ingestError
  // on screen.
  useEffect(() => {
    setScope(teamProfileId, projectKey, piName);
  }, [setScope, teamProfileId, projectKey, piName]);

  // Derive the backlog scope from the team profile (project-first), honouring the per-team JQL override. Empty
  // when nothing is derivable and no override is set — the panel then prompts for a JQL.
  const scopeJql = useMemo(
    () => resolveTeamScope({ teamProfileId, projectKey, piName, rosterMembers, activeRosterTeamName: null, scopeOverrideJql }).jql,
    [teamProfileId, projectKey, piName, rosterMembers, scopeOverrideJql],
  );

  const actionableItems = useMemo(() => items.filter(isActionable), [items]);
  const actionableSignals = useMemo<AgingTriageIssue[]>(() => actionableItems.map((item) => item.signals), [actionableItems]);
  const suggestions = useMemo<AgingTriageSuggestion[]>(
    () => actionableItems.map(toSuggestion).filter((suggestion): suggestion is AgingTriageSuggestion => suggestion !== null),
    [actionableItems],
  );
  const prompt = useMemo(() => buildAgingTriagePrompt(actionableSignals), [actionableSignals]);
  const triageActionModel = useMemo(() => buildTriageActionModel(suggestions, actionableSignals), [suggestions, actionableSignals]);

  // The team's configured stale threshold (app default when unset) — the grooming classifier's idle cutoff.
  const staleDaysThreshold = useMemo(() => loadDashboardConfigFromStorage(teamProfileId).staleDaysThreshold, [teamProfileId]);
  // Deterministic grooming buckets over the actionable queue: rule-based (rank/points/idle/definition), refined
  // by each item's freshly-fetched issue when hydrated. Sits alongside the AI verdict; nothing is written.
  const groomingGroups = useMemo(
    () => groupByGroomingBucket(
      actionableItems,
      (item) => classifyGroomingBucket(item.signals, issuesByKey.get(item.issueKey), staleDaysThreshold),
    ),
    [actionableItems, issuesByKey, staleDaysThreshold],
  );

  // Whether the ghost-done bulk-cancel preview is open, and the feature-less group that seeds it. The
  // "already done, not closed" items are the safe-to-close set, so bulk-cancelling them reuses the same
  // preview→commit transition panel the AI triage table uses (with no parent feature to close alongside).
  const [isGhostDoneBulkOpen, setIsGhostDoneBulkOpen] = useState(false);
  const ghostDoneItems = useMemo(
    () => groomingGroups.find((group) => group.bucket === 'ghost-done')?.entries ?? [],
    [groomingGroups],
  );
  const ghostDoneBulkGroup = useMemo<TriageFeatureGroup>(() => ({
    featureKey: null,
    featureSummary: null,
    featureStatus: null,
    issues: ghostDoneItems.map((item) => ({
      issueKey: item.issueKey,
      verdict: 'cancel-safe' as const, // the bulk panel does not read the verdict; ghost-done is the cancel set
      rationale: '',
      summary: item.signals.summary,
      status: item.signals.status,
      priority: item.signals.priority,
      ageDays: item.signals.ageDays,
    })),
  }), [ghostDoneItems]);

  /**
   * Fetches the enriched backlog only to populate each item's inline detail (full issue + AC field ids). Unlike a
   * Refresh, it deliberately does NOT reconcile or touch the persisted queue — this is pure read-side hydration so
   * a resumed session can show decision context. A failed fetch simply leaves the detail empty; each item then
   * reports an honest "Context unavailable" note rather than a blank.
   */
  const hydrateDetails = useCallback(async (): Promise<void> => {
    if (scopeJql === '') {
      return;
    }
    setIsHydratingDetails(true);
    try {
      const backlog = await fetchAgingBacklog(scopeJql, todayIsoDate());
      setIssuesByKey(backlog.issuesByKey);
      setAcceptanceCriteriaFieldIds(backlog.acceptanceCriteriaFieldIds);
    } catch {
      // Detail is best-effort: the per-item note reports "Context unavailable" when hydration fails.
    } finally {
      setIsHydratingDetails(false);
    }
  }, [scopeJql]);

  // Hydrate each actionable item's full Jira detail once per scope on LOAD — not only when the operator hits
  // Refresh — so a resumed session shows status / owner / AC beside every action button (FR-016). A manual
  // Refresh marks the scope hydrated, so it is never followed by a second, redundant fetch. Mirrors the
  // ref-guarded auto-load pattern used by ArtView's BlueprintTab.
  useEffect(() => {
    if (scopeJql === '' || actionableItems.length === 0 || hydratedScopeRef.current === scopeJql) {
      return;
    }
    hydratedScopeRef.current = scopeJql;
    void hydrateDetails();
  }, [scopeJql, actionableItems.length, hydrateDetails]);

  /** Re-fetches the backlog for the current scope and reconciles it against the saved decisions. */
  const handleRefresh = async (): Promise<void> => {
    if (scopeJql === '') {
      return;
    }
    setIsLoading(true);
    setFetchError(null);
    try {
      const todayIso = todayIsoDate();
      const backlog = await fetchAgingBacklog(scopeJql, todayIso);
      // Fingerprint every fetched issue (status category + team-scoped assignee) so reconcile can re-admit a
      // decided item only on a material change (FR-013), never on a cosmetic edit.
      const currentFingerprintByKey = new Map<string, ItemFingerprint>();
      for (const [issueKey, issue] of backlog.issuesByKey) {
        currentFingerprintByKey.set(issueKey, buildItemFingerprint(issue, teamAssigneeIds));
      }
      const nextItems = reconcile(useBacklogRemediationStore.getState().items, backlog.triageIssues, currentFingerprintByKey, todayIso);
      applyReconcile(nextItems, todayIso);
      setIssuesByKey(backlog.issuesByKey);
      setAcceptanceCriteriaFieldIds(backlog.acceptanceCriteriaFieldIds);
      // A manual Refresh has now supplied this scope's detail, so the on-load auto-hydration must not re-fetch it.
      hydratedScopeRef.current = scopeJql;
    } catch (caughtError) {
      setFetchError(caughtError instanceof Error ? caughtError.message : 'Failed to fetch the backlog.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Parses a pasted assistant reply into verdicts, keeping only issues currently shown, and records them. */
  const handleIngest = (responseText: string): void => {
    try {
      const shownKeys = new Set(actionableSignals.map((signal) => signal.issueKey));
      const parsed = parseAgingTriageResponse(responseText).filter((item) => shownKeys.has(item.issueKey));
      ingestVerdicts(parsed);
      setIngestError(null);
      setTriageFollowUpPrompt(buildAgingTriageFollowUpPrompt(actionableSignals, findMissingTriageKeys(actionableSignals, parsed), false));
    } catch (caughtError) {
      setIngestError(caughtError instanceof Error ? caughtError.message : 'Could not read the response.');
      setTriageFollowUpPrompt(buildAgingTriageFollowUpPrompt(actionableSignals, [], true));
    }
  };

  /**
   * Captures an item's material-change fingerprint at decision time. Prefers the freshly-fetched Jira issue (full
   * status category + assignee); falls back to the item's own signals when deciding on a resumed, not-yet-refreshed
   * queue (no status category is known, but the display-name assignee can still be matched to the team).
   */
  const fingerprintForItem = (item: RemediationItem): ItemFingerprint => {
    const fetchedIssue = issuesByKey.get(item.issueKey);
    if (fetchedIssue !== undefined) {
      return buildItemFingerprint(fetchedIssue, teamAssigneeIds);
    }
    const assignee = item.signals.assignee;
    return { statusCategoryKey: '', assigneeKey: assignee !== null && teamAssigneeIds.has(assignee) ? assignee : null };
  };

  /** Records a terminal decision on an item, stamping the fingerprint used to detect a later material change. */
  const handleDecide = (item: RemediationItem, status: RemediationStatus): void => {
    decide(item.issueKey, status, fingerprintForItem(item), todayIsoDate());
  };

  /** Hides an item until SNOOZE_DAYS from now, then it returns to the actionable queue on the next reconcile. */
  const handleSnooze = (item: RemediationItem): void => {
    snooze(item.issueKey, isoDateDaysAhead(SNOOZE_DAYS));
  };

  /** Records the issues a bulk close actually transitioned in Jira as `canceled` in this team's queue. */
  const handleItemsCanceled = (issueKeys: readonly string[]): void => {
    const decidedAtIso = todayIsoDate();
    const itemByKey = new Map(items.map((item) => [item.issueKey, item]));
    for (const issueKey of issueKeys) {
      const item = itemByKey.get(issueKey);
      if (item !== undefined) {
        decide(issueKey, 'canceled', fingerprintForItem(item), decidedAtIso);
      }
    }
  };

  /** Renders one actionable queue item as a card — key (drill-in), meta chips, summary, AC, and actions. */
  function renderQueueItem(item: RemediationItem): React.JSX.Element {
    // Read this item's acceptance criteria from its freshly-fetched issue, when hydrated, for the AC line.
    const fullIssue = issuesByKey.get(item.issueKey);
    const acceptanceCriteriaText = fullIssue !== undefined
      ? readAcceptanceCriteriaText(fullIssue, acceptanceCriteriaFieldIds)
      : null;
    return (
      <li key={item.issueKey} className={groom.itemCard}>
        <div className={groom.itemTopRow}>
          <button
            type="button"
            className={groom.itemKeyButton}
            aria-label={`Open ${item.issueKey}`}
            onClick={() => openQuickLookup(item.issueKey)}
          >
            {item.issueKey}
          </button>
          {item.verdict !== null && <span className={groom.verdictTag}>{item.verdict}</span>}
          <RemediationMetaRow signals={item.signals} issue={fullIssue} staleDaysThreshold={staleDaysThreshold} />
        </div>
        <span className={groom.itemSummary}>{item.signals.summary}</span>
        {acceptanceCriteriaText !== null && (
          <span className={groom.itemAc}><strong>AC:</strong> {acceptanceCriteriaText}</span>
        )}
        {acceptanceCriteriaText === null && fullIssue === undefined && isHydratingDetails && (
          <span role="status" className={groom.itemContextNote}>Loading context…</span>
        )}
        <div className={groom.itemActions}>
          <button type="button" className={`${groom.actionBtn} ${groom.btnDanger}`} aria-label={`Cancel ${item.issueKey}`} onClick={() => handleDecide(item, 'canceled')}>Cancel</button>
          <button type="button" className={`${groom.actionBtn} ${groom.btnSuccess}`} aria-label={`Keep ${item.issueKey}`} onClick={() => handleDecide(item, 'kept')}>Keep</button>
          <button type="button" className={groom.actionBtn} aria-label={`Dismiss ${item.issueKey}`} onClick={() => handleDecide(item, 'dismissed')}>Dismiss</button>
          <button type="button" className={groom.actionBtn} aria-label={`Snooze ${item.issueKey}`} onClick={() => handleSnooze(item)}>Snooze</button>
        </div>
      </li>
    );
  }

  return (
    // The triage workflow (scope, refresh, manual decisions, action table) renders unconditionally —
    // it does not need AI. Only the copy/paste verdict accelerator below self-gates on Ctrl+Alt+Z, so
    // the tab is fully usable without unlocking AI (which previously blanked the whole panel).
    <>
      <h3 className={groom.panelHeader}>Backlog remediation</h3>
      <p className={styles.captionText}>
        Triage this team&apos;s NOT-Done backlog, grouped into rule-based grooming buckets — already done but not
        closed, likely cancel, never started, or just stale. Keep, Cancel, Dismiss, or Snooze each item; decisions
        persist per team and resume when you return.
      </p>
      {actionableItems.length > 0 && (
        <div className={groom.summaryStrip} aria-label="Grooming bucket summary">
          {groomingGroups.map((group) => {
            const presentation = BUCKET_PRESENTATION[group.bucket];
            return (
              <span key={group.bucket} className={`${groom.summaryPill} ${TONE_CLASS[presentation.tone]}`}>
                <span aria-hidden="true">{presentation.icon}</span>
                {group.meta.label}
                <span className={groom.summaryPillCount}>{group.entries.length}</span>
              </span>
            );
          })}
        </div>
      )}
      <label className={styles.controlLabel}>
        Scope override (JQL)
        <input
          value={scopeOverrideJql ?? ''}
          onChange={(event) => setScopeOverrideJql(event.target.value.trim() === '' ? null : event.target.value)}
          placeholder="leave blank to scope by the team's project"
          className={styles.textInput}
          style={{ minWidth: 260 }}
          aria-label="Backlog remediation scope override"
        />
      </label>
      {scopeJql === '' && (
        <p className={styles.captionText}>
          This team has no project or roster to scope from — enter a JQL override above to load its backlog.
        </p>
      )}
      <div className={styles.aiPanelActions}>
        <button
          type="button"
          className={`${styles.actionButton} ${styles.primaryButton}`}
          onClick={() => void handleRefresh()}
          disabled={isLoading || scopeJql === ''}
        >
          {isLoading ? 'Refreshing…' : 'Refresh backlog'}
        </button>
      </div>
      {fetchError !== null && <p role="alert" className={styles.warningText}>{fetchError}</p>}
      {actionableItems.length > 0 && (
        <div aria-label="Backlog grooming buckets">
          {groomingGroups.map((group) => {
            const isGhostDone = group.bucket === 'ghost-done';
            const presentation = BUCKET_PRESENTATION[group.bucket];
            return (
              <section key={group.bucket} className={`${groom.bucketSection} ${TONE_CLASS[presentation.tone]}`}>
                <div className={groom.bucketHeader}>
                  <span className={groom.bucketIcon} aria-hidden="true">{presentation.icon}</span>
                  <h4 className={groom.bucketTitle}>
                    {/* The header title doubles as a deep link: it opens the Jira issue navigator in a new
                        tab scoped to exactly this bucket's keys, so each section is workable in Jira itself.
                        With no base URL the href is the raw JQL — pasteable into Jira's search bar. */}
                    <a
                      className={groom.bucketTitleLink}
                      href={buildJiraIssueNavigatorUrl(group.entries.map((entry) => entry.issueKey), jiraBaseUrl)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${group.meta.label} in Jira`}
                      title="Open this bucket's issues in Jira (new tab)"
                    >
                      {group.meta.label}
                      <span className={groom.bucketTitleLinkGlyph} aria-hidden="true">↗</span>
                    </a>
                  </h4>
                  <span className={groom.bucketCount}>{group.entries.length}</span>
                  <span className={groom.bucketSpacer} />
                  {isGhostDone && group.entries.length > 0 && (
                    <button
                      type="button"
                      className={groom.bulkButton}
                      onClick={() => setIsGhostDoneBulkOpen((isOpen) => !isOpen)}
                    >
                      {isGhostDoneBulkOpen ? 'Hide bulk cancel' : `Bulk cancel (${group.entries.length})`}
                    </button>
                  )}
                </div>
                <p className={groom.bucketBlurb}>{group.meta.blurb}</p>
                {isGhostDone && isGhostDoneBulkOpen && (
                  <AgingBulkClosePanel
                    featureGroup={ghostDoneBulkGroup}
                    onClose={() => setIsGhostDoneBulkOpen(false)}
                    onItemsClosed={handleItemsCanceled}
                  />
                )}
                <ul className={groom.itemList} aria-label={`${group.meta.label} items`}>
                  {group.entries.map(renderQueueItem)}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      <AgingTriageActionTable
        model={triageActionModel}
        issuesByKey={issuesByKey}
        acceptanceCriteriaFieldIds={acceptanceCriteriaFieldIds}
        onItemsCanceled={handleItemsCanceled}
      />

      {/* Optional AI accelerator: proposes verdicts to copy/paste. Self-gates on Ctrl+Alt+Z and
          renders nothing while locked, so it never blocks the manual triage above. */}
      <ReportAiPanel
        title="Backlog remediation triage"
        prompt={prompt}
        ingestLabel="Ingest verdicts"
        onIngest={handleIngest}
        error={ingestError}
        followUpPrompt={triageFollowUpPrompt}
        followUpFieldId="backlog-remediation-follow-up"
      />
    </>
  );
}
