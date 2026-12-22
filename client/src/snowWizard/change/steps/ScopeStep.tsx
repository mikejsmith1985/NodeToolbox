// ScopeStep.tsx — Step 1 "What's in this change?": choose the Jira work by release or by search, then remove or add single issues.
//
// Every search is Toolbox's own (useCrgState fetchIssues / addIssues); the release list is Jira's own, so a release is
// picked, never typed. Adding one issue by key runs the same additive search with a one-issue query.

import { useEffect, useId, useRef, useState } from 'react';

import { jiraGet } from '../../../services/jiraApi.ts';
import { normaliseIssueKey } from '../../../views/SnowHub/chgFormula/changeIssueList.ts';
import ProjectKeyPicker from '../../shell/ProjectKeyPicker.tsx';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import { describeSearchFailure, prepareJiraSearch } from '../jiraSearchText.ts';
import { loadLastScopeChoice, saveLastScopeChoice } from '../lastScopeChoice.ts';
import StartFromCard from './StartFromCard.tsx';

interface JiraProjectOption {
  key: string;
  name: string;
}

/** A pending one-issue add: the query it runs, and what to put back afterwards. */
interface PendingIssueAdd {
  jql: string;
  previousFetchMode: 'project' | 'jql';
  previousJql: string;
  hasStarted: boolean;
}

/** Jira's own project list for the release picker; empty until it loads. */
function useJiraProjectOptions(): JiraProjectOption[] {
  const [projectOptions, setProjectOptions] = useState<JiraProjectOption[]>([]);
  useEffect(() => {
    let isCurrent = true;
    jiraGet<JiraProjectOption[]>('/rest/api/2/project')
      .then((projects) => { if (isCurrent) setProjectOptions(projects.map((project) => ({ key: project.key, name: project.name }))); })
      .catch(() => { if (isCurrent) setProjectOptions([]); });
    return () => { isCurrent = false; };
  }, []);
  return projectOptions;
}

/** Runs a one-issue additive search once the draft holds its query, then puts the user's own search back. */
function usePendingIssueAdd(crg: ChangeStepProps['crg']) {
  const pendingAddRef = useRef<PendingIssueAdd | null>(null);
  const { customJql, fetchMode, isFetchingIssues } = crg.state;
  const { addIssues, setFetchMode, setCustomJql } = crg.actions;
  useEffect(() => {
    const pendingAdd = pendingAddRef.current;
    if (!pendingAdd) return;
    if (!pendingAdd.hasStarted && customJql === pendingAdd.jql && fetchMode === 'jql') {
      pendingAddRef.current = { ...pendingAdd, hasStarted: true };
      void addIssues();
      return;
    }
    if (pendingAdd.hasStarted && !isFetchingIssues) {
      pendingAddRef.current = null;
      setFetchMode(pendingAdd.previousFetchMode);
      setCustomJql(pendingAdd.previousJql);
    }
  }, [customJql, fetchMode, isFetchingIssues, addIssues, setFetchMode, setCustomJql]);

  return (issueKey: string) => {
    const jql = `key = ${issueKey}`;
    pendingAddRef.current = { jql, previousFetchMode: fetchMode, previousJql: customJql, hasStarted: false };
    setFetchMode('jql');
    setCustomJql(jql);
  };
}

/**
 * Puts back the last project, then the last release once Jira lists it as still unreleased (a shipped release is not
 * listed, so it is simply not chosen). Runs once per screen, and only on an empty choice, so it never overrides a pick.
 */
function useRememberedScope(crg: ChangeStepProps['crg'], projectOptions: readonly JiraProjectOption[]) {
  const rememberedRef = useRef(loadLastScopeChoice());
  const hasRestoredProjectRef = useRef(false);
  const hasRestoredReleaseRef = useRef(false);
  const { projectKey, fixVersion, availableFixVersions, fetchedIssues } = crg.state;
  const { setProjectKey, setFixVersion } = crg.actions;
  useEffect(() => {
    const remembered = rememberedRef.current;
    if (hasRestoredProjectRef.current || projectOptions.length === 0 || projectKey !== '' || fetchedIssues.length > 0) return;
    hasRestoredProjectRef.current = true;
    if (projectOptions.some((project) => project.key === remembered.projectKey)) setProjectKey(remembered.projectKey);
  }, [projectOptions, projectKey, fetchedIssues.length, setProjectKey]);
  useEffect(() => {
    const remembered = rememberedRef.current;
    if (hasRestoredReleaseRef.current || !hasRestoredProjectRef.current || projectKey !== remembered.projectKey || fixVersion !== '' || availableFixVersions.length === 0) return;
    hasRestoredReleaseRef.current = true;
    if (availableFixVersions.includes(remembered.fixVersion)) setFixVersion(remembered.fixVersion);
  }, [projectKey, fixVersion, availableFixVersions, setFixVersion]);
}

/**
 * Searches Jira as soon as the user picks a release, so the common path has no extra button. Only a pick made on this
 * screen triggers it (a remembered or resumed release does not), because a search replaces the found list and its ticks.
 */
function useSearchOnReleasePick(crg: ChangeStepProps['crg'], onSearched: () => void) {
  const pickedReleaseRef = useRef('');
  const { fixVersion, fetchMode, projectKey, isFetchingIssues } = crg.state;
  const { fetchIssues } = crg.actions;
  useEffect(() => {
    if (pickedReleaseRef.current === '' || pickedReleaseRef.current !== fixVersion || fetchMode !== 'project' || projectKey === '' || isFetchingIssues) return;
    pickedReleaseRef.current = '';
    onSearched();
    void fetchIssues();
  }, [fixVersion, fetchMode, projectKey, isFetchingIssues, fetchIssues, onSearched]);
  return (releaseName: string) => { pickedReleaseRef.current = releaseName; };
}

/**
 * Runs the "By search" box's search once it has been readied (a key list or link rewritten, curly quotes straightened):
 * the readied text is put in the box first, so the person sees what was searched, and the search runs once the draft
 * holds it. A search with a bracket or quote mistake is not sent; its plain reason is handed back instead.
 */
function useTypedSearch(crg: ChangeStepProps['crg'], onSearched: () => void) {
  const pendingJqlRef = useRef<string | null>(null);
  const [searchProblem, setSearchProblem] = useState('');
  const { customJql, fetchMode } = crg.state;
  const { fetchIssues, setCustomJql } = crg.actions;
  useEffect(() => {
    if (pendingJqlRef.current === null || pendingJqlRef.current !== customJql || fetchMode !== 'jql') return;
    pendingJqlRef.current = null;
    void fetchIssues();
  }, [customJql, fetchMode, fetchIssues]);

  const runTypedSearch = () => {
    const preparedSearch = prepareJiraSearch(customJql);
    setSearchProblem(preparedSearch.problem ?? '');
    if (preparedSearch.problem) return;
    onSearched();
    if (preparedSearch.jql === customJql) { void fetchIssues(); return; }
    pendingJqlRef.current = preparedSearch.jql;
    setCustomJql(preparedSearch.jql);
  };
  const clearSearchProblem = () => setSearchProblem('');
  return { runTypedSearch, searchProblem, clearSearchProblem };
}

/** By release (project + release) or by search. */
function FindIssuesPanel({ crg, onSearched }: Pick<ChangeStepProps, 'crg'> & { onSearched: () => void }) {
  const projectOptions = useJiraProjectOptions();
  useRememberedScope(crg, projectOptions);
  const markReleasePicked = useSearchOnReleasePick(crg, onSearched);
  const { runTypedSearch, searchProblem, clearSearchProblem } = useTypedSearch(crg, onSearched);
  const projectId = useId();
  const versionId = useId();
  const searchId = useId();
  const { state, actions } = crg;
  const canSearch = state.fetchMode === 'jql' ? state.customJql.trim() !== '' : state.projectKey !== '' && state.fixVersion !== '';
  function chooseProject(projectKey: string) {
    saveLastScopeChoice({ projectKey: projectKey.toUpperCase(), fixVersion: '' });
    actions.setProjectKey(projectKey);
  }
  function chooseRelease(releaseName: string) {
    saveLastScopeChoice({ projectKey: state.projectKey, fixVersion: releaseName });
    markReleasePicked(releaseName);
    actions.setFixVersion(releaseName);
  }
  function findIssues() {
    if (state.fetchMode === 'jql') { runTypedSearch(); return; }
    onSearched();
    void actions.fetchIssues();
  }
  return (
    <div className={styles.card}>
      <div className={styles.choiceRow}>
        <button type="button" className={state.fetchMode === 'project' ? styles.choiceButtonSelected : styles.choiceButton} onClick={() => actions.setFetchMode('project')}>By release</button>
        <button type="button" className={state.fetchMode === 'jql' ? styles.choiceButtonSelected : styles.choiceButton} onClick={() => actions.setFetchMode('jql')}>By search</button>
      </div>
      {state.fetchMode === 'project' ? (
        <div className={styles.fieldRow}>
          <div className={styles.fieldGroup}>
            <ProjectKeyPicker id={projectId} projects={projectOptions} value={state.projectKey} isLoading={projectOptions.length === 0} onChoose={chooseProject} />
          </div>
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel} htmlFor={versionId}>Release</label>
            <select id={versionId} className={styles.selectField} value={state.fixVersion} disabled={state.availableFixVersions.length === 0} onChange={(changeEvent) => chooseRelease(changeEvent.target.value)}>
              <option value="">{state.availableFixVersions.length > 0 ? 'Choose…' : 'Choose a project first'}</option>
              {state.availableFixVersions.map((versionName) => <option key={versionName} value={versionName}>{versionName}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={searchId}>Jira search</label>
          <p className={styles.hint}>Type a Jira search, or paste issue keys (ABC-1, ABC-2) or a Jira search link.</p>
          <textarea id={searchId} className={styles.textArea} value={state.customJql} placeholder="project = ABC AND labels = release-12" onChange={(changeEvent) => { clearSearchProblem(); actions.setCustomJql(changeEvent.target.value); }} />
          {searchProblem ? <p className={styles.errorText} role="alert">{searchProblem}</p> : null}
        </div>
      )}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} disabled={!canSearch || state.isFetchingIssues} onClick={findIssues}>Find the issues</button>
      </div>
    </div>
  );
}

/** One plain sentence on what the search found and what is ticked. */
function describeFoundIssues(foundCount: number, tickedCount: number): string {
  const issueWord = foundCount === 1 ? 'issue' : 'issues';
  if (tickedCount === foundCount) {
    return `${foundCount} ${issueWord} found and ${foundCount === 1 ? 'it is' : 'all'} ticked. Untick any that are not in this change.`;
  }
  return `${foundCount} ${issueWord} found, ${tickedCount} ticked. Untick any that are not in this change.`;
}

/** The found issues, each with a tick to keep or drop it. */
function IssueChecklist({ crg, hasSearched }: Pick<ChangeStepProps, 'crg'> & { hasSearched: boolean }) {
  const { state, actions } = crg;
  if (state.fetchedIssues.length === 0) {
    return hasSearched && !state.isFetchingIssues && !state.fetchError
      ? <p className={styles.noticeText}>That found no issues. Choose another release, or search instead.</p> : null;
  }
  return (
    <div className={styles.card}>
      <p className={styles.stepIntro}>{describeFoundIssues(state.fetchedIssues.length, state.selectedIssueKeys.size)}</p>
      <h3 className={styles.cardTitle}>{`${state.selectedIssueKeys.size} of ${state.fetchedIssues.length} issues chosen`}</h3>
      <ul className={styles.itemList}>
        {state.fetchedIssues.map((issue) => (
          <li key={issue.key}>
            <label className={styles.checkboxRow}>
              <input type="checkbox" checked={state.selectedIssueKeys.has(issue.key)} onChange={() => actions.toggleIssueSelection(issue.key)} />
              {`${issue.key} — ${issue.fields.summary}`}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One more issue, by its key. */
function AddIssueByKey({ onAdd, isBusy }: { onAdd: (issueKey: string) => void; isBusy: boolean }) {
  const keyFieldId = useId();
  const [typedKey, setTypedKey] = useState('');
  const [keyProblem, setKeyProblem] = useState('');
  function handleAdd() {
    const issueKey = normaliseIssueKey(typedKey);
    if (!issueKey) { setKeyProblem('That does not look like a Jira key, such as ABC-123.'); return; }
    setKeyProblem('');
    setTypedKey('');
    onAdd(issueKey);
  }
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={keyFieldId}>Add one more issue by its key</label>
      <div className={styles.buttonRow}>
        <input id={keyFieldId} className={styles.inputField} value={typedKey} placeholder="ABC-123" onChange={(changeEvent) => setTypedKey(changeEvent.target.value)} />
        <button type="button" className={styles.secondaryButton} disabled={isBusy || typedKey.trim() === ''} onClick={handleAdd}>Add</button>
      </div>
      {keyProblem ? <p className={styles.errorText}>{keyProblem}</p> : null}
    </div>
  );
}

/** Step 1: the Jira work this change delivers. */
export default function ScopeStep({ crg, session, updateSession }: ChangeStepProps) {
  const [hasSearched, setHasSearched] = useState(false);
  const addIssueByKey = usePendingIssueAdd(crg);
  const isModify = session.mode === 'modify';
  return (
    <div>
      <p className={styles.stepIntro}>
        {isModify ? 'Add any Jira issue this change now also covers. If nothing changed, skip this step.' : 'Choose the Jira work this change delivers.'}
      </p>
      {isModify ? null : <StartFromCard crg={crg} updateSession={updateSession} isOpenByDefault={Boolean(session.linkedTemplate)} />}
      {isModify ? null : <FindIssuesPanel crg={crg} onSearched={() => setHasSearched(true)} />}
      {crg.state.isFetchingIssues ? <p className={styles.hint} role="status">Looking in Jira…</p> : null}
      {crg.state.fetchError ? <p className={styles.errorText}>{describeSearchFailure(crg.state.fetchError)}</p> : null}
      {crg.state.fetchNotice ? <p className={styles.hint}>{crg.state.fetchNotice}</p> : null}
      <IssueChecklist crg={crg} hasSearched={hasSearched} />
      <AddIssueByKey onAdd={addIssueByKey} isBusy={crg.state.isFetchingIssues} />
    </div>
  );
}
