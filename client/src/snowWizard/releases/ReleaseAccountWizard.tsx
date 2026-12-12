// ReleaseAccountWizard.tsx — The "Write up my releases" job: reads the changes planned in a period the user picks
// (a quick choice or their own dates), keeps those matching their search words (ESI recon by default; their own
// changes, or anyone's), lets the user tick in or out any change, and hands back a readable account plus a Copilot
// prompt that turns it into a brag post. Read-only.

import { useEffect, useMemo, useState } from 'react';

import { buildChangeLink } from '../change/createOutcome.ts';
import { installReadOnlySnowTransport } from '../review/readOnlyTransport.ts';
import CopyButton from '../shell/CopyButton.tsx';
import PromptPartsSender from '../shell/PromptPartsSender.tsx';
import ResumedJobNotice from '../shell/ResumedJobNotice.tsx';
import { useResumableJobState } from '../shell/useResumableJobState.ts';
import type { WizardJobProps } from '../shell/wizardJobProps.ts';
import { loadSnowUrl } from '../shell/wizardSettings.ts';
import shellStyles from '../shell/WizardShell.module.css';
import {
  buildReleasePostPrompt, calculateWindowStart, DEFAULT_RELEASE_TOPIC_TERMS, describeReleasePeriod, describeSearchProblem,
  formatDateOnly, parseDateOnly, parseTopicTerms, readReleaseAccount, RELEASE_READ_LIMIT, RELEASE_TOPIC_STORAGE_KEY,
  RELEASE_WINDOW_MONTHS, RELEASE_WINDOW_PRESET_MONTHS, renderReleaseAccount, type ReleaseAccountRead, type ReleaseChange,
  type ReleaseSearchCriteria, type ReleaseSearchScope,
} from './releaseAccount.ts';
import styles from './ReleaseAccountWizard.module.css';

// ── Words and ids ──

const TERMS_FIELD_ID = 'release-topic-terms';
const EXCLUDE_FIELD_ID = 'release-exclude-terms';
const PERIOD_FIELD_ID = 'release-period';
const FROM_FIELD_ID = 'release-from-date';
const TO_FIELD_ID = 'release-to-date';
const ACCOUNT_FIELD_ID = 'release-account-text';
const READ_ONLY_NOTICE = 'This only reads ServiceNow — nothing is changed.';
const READ_FAILED_TEXT = 'We couldn\'t read the changes just now. Make sure ServiceNow is connected, then try again.';
const DOWNLOAD_FILE_NAME = 'release-account.md';
/** Where the whole search form is remembered between visits. */
export const RELEASE_SEARCH_STORAGE_KEY = 'snowWizard:releaseSearch';
/** The period choice that shows the two date pickers. */
const CUSTOM_PERIOD = 'custom';

// ── The search form ──

/** The search form exactly as the user typed it, so it can be remembered and shown again. */
interface ReleaseSearchForm {
  termsText: string;
  excludeText: string;
  scope: ReleaseSearchScope;
  shouldSkipCancelled: boolean;
  /** A number of months back from today, or "custom" for the user's own from/to dates. */
  periodChoice: string;
  fromText: string;
  toText: string;
}

function buildDefaultForm(now: Date): ReleaseSearchForm {
  return {
    termsText: DEFAULT_RELEASE_TOPIC_TERMS.join(', '),
    excludeText: '',
    scope: 'mine',
    shouldSkipCancelled: true,
    periodChoice: String(RELEASE_WINDOW_MONTHS),
    fromText: formatDateOnly(calculateWindowStart(now)),
    toText: formatDateOnly(now),
  };
}

/** The remembered form, or the defaults; words saved by the first version of this job are carried over. */
function loadSavedForm(now: Date): ReleaseSearchForm {
  const defaultForm = buildDefaultForm(now);
  try {
    const savedFormText = localStorage.getItem(RELEASE_SEARCH_STORAGE_KEY);
    if (savedFormText) return { ...defaultForm, ...(JSON.parse(savedFormText) as Partial<ReleaseSearchForm>) };
    const legacyTermsText = localStorage.getItem(RELEASE_TOPIC_STORAGE_KEY);
    return legacyTermsText === null ? defaultForm : { ...defaultForm, termsText: legacyTermsText };
  } catch {
    return defaultForm;
  }
}

function saveForm(searchForm: ReleaseSearchForm): void {
  try {
    localStorage.setItem(RELEASE_SEARCH_STORAGE_KEY, JSON.stringify(searchForm));
  } catch {
    // Storage can be blocked for a page opened from a file; the search simply is not remembered.
  }
}

/** The form as a search, or the plain-English reason it can't run yet. */
function readSearchCriteria(searchForm: ReleaseSearchForm, now: Date): { criteria: ReleaseSearchCriteria | null; problemText: string | null } {
  const isCustomPeriod = searchForm.periodChoice === CUSTOM_PERIOD;
  const windowStart = isCustomPeriod ? parseDateOnly(searchForm.fromText) : calculateWindowStart(now, Number(searchForm.periodChoice));
  const windowEnd = isCustomPeriod ? parseDateOnly(searchForm.toText) : now;
  if (!windowStart || !windowEnd) return { criteria: null, problemText: 'Pick both a "from" and a "to" date.' };
  const criteria: ReleaseSearchCriteria = {
    includeTerms: parseTopicTerms(searchForm.termsText),
    excludeTerms: parseTopicTerms(searchForm.excludeText),
    scope: searchForm.scope,
    shouldSkipCancelled: searchForm.shouldSkipCancelled,
    windowStart,
    windowEnd,
  };
  const problemText = describeSearchProblem(criteria);
  return problemText ? { criteria: null, problemText } : { criteria, problemText: null };
}

// ── State ──

/** What is saved as the job goes: the last read, the words it used, and which changes are ticked in. */
interface ReleaseSavedState {
  accountRead: ReleaseAccountRead | null;
  /** The search words of the last read, so the account's title does not change while the user edits the form. */
  readTerms: string[];
  includedNumbers: string[];
}

function createInitialReleaseState(): ReleaseSavedState {
  return { accountRead: null, readTerms: [], includedNumbers: [] };
}

/** Reads a saved job back; the read's two dates were stored as text and become dates again. */
function parseSavedReleaseState(savedText: string): ReleaseSavedState {
  const saved = JSON.parse(savedText) as ReleaseSavedState;
  if (!saved.accountRead) return saved;
  return { ...saved, accountRead: { ...saved.accountRead, windowStart: new Date(saved.accountRead.windowStart), windowEnd: new Date(saved.accountRead.windowEnd) } };
}

function readReleaseStepId(saved: ReleaseSavedState): string {
  return saved.accountRead ? 'account' : 'search';
}

/** Everything the job remembers: the search form (kept between visits), the last read, and which changes are ticked in. */
function useReleaseAccountJob() {
  const [searchForm, setSearchForm] = useState(() => loadSavedForm(new Date()));
  const { state: saved, setState: setSaved, resumedAgeText, startOver: forgetSavedJob } = useResumableJobState<ReleaseSavedState>({
    kind: 'releaseAccount', firstStepId: 'search', createInitialState: createInitialReleaseState, parseSavedState: parseSavedReleaseState, readStepId: readReleaseStepId,
  });
  const includedNumbers: ReadonlySet<string> = useMemo(() => new Set(saved.includedNumbers), [saved.includedNumbers]);
  const [isLoading, setIsLoading] = useState(false);
  const [problemText, setProblemText] = useState<string | null>(null);
  const formProblemText = useMemo(() => readSearchCriteria(searchForm, new Date()).problemText, [searchForm]);

  // The guard lasts as long as the job is open; its cleanup puts the original connection back on exit.
  useEffect(() => installReadOnlySnowTransport(), []);
  // What was typed is kept even if the user leaves before pressing Find.
  useEffect(() => saveForm(searchForm), [searchForm]);

  function updateForm(formChanges: Partial<ReleaseSearchForm>) {
    setSearchForm((currentForm) => ({ ...currentForm, ...formChanges }));
  }

  async function findReleases() {
    const { criteria } = readSearchCriteria(searchForm, new Date());
    if (isLoading || !criteria) return;
    setIsLoading(true);
    setProblemText(null);
    try {
      installReadOnlySnowTransport(); // Re-guards a connection the Wizard replaced after a reconnect.
      const freshRead = await readReleaseAccount(criteria);
      setSaved({ accountRead: freshRead, readTerms: criteria.includeTerms, includedNumbers: freshRead.matchingChanges.map((change) => change.number) });
    } catch {
      setProblemText(READ_FAILED_TEXT);
    } finally {
      setIsLoading(false);
    }
  }

  function toggleChange(changeNumber: string) {
    setSaved((current) => ({
      ...current,
      includedNumbers: current.includedNumbers.includes(changeNumber)
        ? current.includedNumbers.filter((number) => number !== changeNumber)
        : [...current.includedNumbers, changeNumber],
    }));
  }

  function startOver() {
    forgetSavedJob();
    setProblemText(null);
  }

  return {
    searchForm, updateForm, formProblemText, readTerms: saved.readTerms, accountRead: saved.accountRead, includedNumbers, toggleChange,
    isLoading, problemText, findReleases, resumedAgeText, startOver,
  };
}

type ReleaseAccountJob = ReturnType<typeof useReleaseAccountJob>;

function downloadAccount(accountText: string): void {
  const accountBlob = new Blob([accountText], { type: 'text/markdown' });
  const downloadUrl = URL.createObjectURL(accountBlob);
  const downloadLink = document.createElement('a');
  downloadLink.href = downloadUrl;
  downloadLink.download = DOWNLOAD_FILE_NAME;
  downloadLink.click();
  URL.revokeObjectURL(downloadUrl);
}

// ── Pieces ──

/** The period: a quick choice of months back from today, or the user's own from/to dates. */
function PeriodFields({ job }: { job: ReleaseAccountJob }) {
  const { searchForm, updateForm } = job;
  return (
    <>
      <label className={shellStyles.fieldLabel} htmlFor={PERIOD_FIELD_ID}>Period (by planned start date)</label>
      <select id={PERIOD_FIELD_ID} className={shellStyles.inputField} value={searchForm.periodChoice} onChange={(event) => updateForm({ periodChoice: event.target.value })}>
        {RELEASE_WINDOW_PRESET_MONTHS.map((months) => (
          <option key={months} value={String(months)}>{`Last ${months} ${months === 1 ? 'month' : 'months'}`}</option>
        ))}
        <option value={CUSTOM_PERIOD}>Pick my own dates</option>
      </select>
      {searchForm.periodChoice === CUSTOM_PERIOD && (
        <div className={styles.dateRow}>
          <span className={styles.dateField}>
            <label className={shellStyles.fieldLabel} htmlFor={FROM_FIELD_ID}>From</label>
            <input id={FROM_FIELD_ID} type="date" className={shellStyles.inputField} value={searchForm.fromText} onChange={(event) => updateForm({ fromText: event.target.value })} />
          </span>
          <span className={styles.dateField}>
            <label className={shellStyles.fieldLabel} htmlFor={TO_FIELD_ID}>To</label>
            <input id={TO_FIELD_ID} type="date" className={shellStyles.inputField} value={searchForm.toText} onChange={(event) => updateForm({ toText: event.target.value })} />
          </span>
        </div>
      )}
    </>
  );
}

/** Whose changes to read. */
function ScopeFields({ job }: { job: ReleaseAccountJob }) {
  const scopeOptions: ReadonlyArray<{ scope: ReleaseSearchScope; label: string }> = [
    { scope: 'mine', label: 'Changes assigned to me' },
    { scope: 'anyone', label: 'Anyone\'s changes that mention the search words' },
  ];
  return (
    <fieldset className={styles.scopeGroup}>
      <legend className={shellStyles.fieldLabel}>Whose changes</legend>
      {scopeOptions.map((option) => (
        <label key={option.scope} className={styles.choiceLabel}>
          <input type="radio" name="release-scope" checked={job.searchForm.scope === option.scope} onChange={() => job.updateForm({ scope: option.scope })} />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}

/** The search form and the Find button. */
function SearchCard({ job }: { job: ReleaseAccountJob }) {
  const { searchForm, updateForm } = job;
  const isFindBlocked = job.isLoading || job.formProblemText !== null;
  return (
    <div className={shellStyles.card}>
      <p className={shellStyles.hint}>{`Finds the changes planned to start in the period you pick and keeps the ones that match your search. ${READ_ONLY_NOTICE}`}</p>
      <label className={shellStyles.fieldLabel} htmlFor={TERMS_FIELD_ID}>Keep changes that mention any of (separate with commas; leave empty for every change)</label>
      <input
        id={TERMS_FIELD_ID}
        className={shellStyles.inputField}
        value={searchForm.termsText}
        autoComplete="off"
        onChange={(event) => updateForm({ termsText: event.target.value })}
        onKeyDown={(event) => { if (event.key === 'Enter') void job.findReleases(); }}
      />
      <label className={shellStyles.fieldLabel} htmlFor={EXCLUDE_FIELD_ID}>Leave out changes that mention any of (optional)</label>
      <input id={EXCLUDE_FIELD_ID} className={shellStyles.inputField} value={searchForm.excludeText} autoComplete="off" onChange={(event) => updateForm({ excludeText: event.target.value })} />
      <p className={shellStyles.hint}>Words are looked for in the title, description, justification, plans, close notes, and the item and service the change touches. Capitals, spaces and dashes don&apos;t matter: &quot;ESI recon&quot; also finds &quot;ESI-Recon&quot;, &quot;ESIRecon&quot; and &quot;ESI reconciliation&quot;.</p>
      <PeriodFields job={job} />
      <ScopeFields job={job} />
      {searchForm.scope === 'anyone' && <p className={shellStyles.hint}>For anyone&apos;s changes, ServiceNow first narrows by the words exactly as typed in the title, description or justification, so try each spelling you use.</p>}
      <label className={styles.choiceLabel}>
        <input type="checkbox" checked={searchForm.shouldSkipCancelled} onChange={(event) => updateForm({ shouldSkipCancelled: event.target.checked })} />
        Leave out cancelled changes
      </label>
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.primaryButton} disabled={isFindBlocked} onClick={() => { void job.findReleases(); }}>
          {job.isLoading ? 'Reading the changes…' : 'Find releases'}
        </button>
      </div>
      {job.formProblemText && <p className={shellStyles.hint} role="status">{job.formProblemText}</p>}
      {job.problemText && <p className={styles.problem} role="alert">{job.problemText}</p>}
    </div>
  );
}

function ChangeRow({ change, isIncluded, onToggle }: { change: ReleaseChange; isIncluded: boolean; onToggle: () => void }) {
  return (
    <li className={styles.changeRow}>
      <input type="checkbox" checked={isIncluded} onChange={onToggle} aria-label={`Include ${change.number}`} />
      <span className={styles.changeText}>
        <a href={buildChangeLink(loadSnowUrl(), change.number)} target="_blank" rel="noreferrer">{change.number}</a>
        {` — ${change.shortDescription || '(no title)'}`}
        <span className={shellStyles.hint}>{[change.plannedStart, change.stateLabel].filter((part) => part !== '').join(' · ')}</span>
      </span>
    </li>
  );
}

/** Every change read, matches ticked first, so the user can see what was left out and add it back. */
function ChangeListCard({ job, accountRead }: { job: ReleaseAccountJob; accountRead: ReleaseAccountRead }) {
  const matchingNumbers = new Set(accountRead.matchingChanges.map((change) => change.number));
  const otherChanges = accountRead.allChanges.filter((change) => !matchingNumbers.has(change.number));
  const renderRows = (changes: ReleaseChange[]) => changes.map((change) => (
    <ChangeRow key={change.number} change={change} isIncluded={job.includedNumbers.has(change.number)} onToggle={() => job.toggleChange(change.number)} />
  ));
  return (
    <div className={shellStyles.card}>
      <h3 className={shellStyles.cardTitle}>{`${accountRead.matchingChanges.length} of ${accountRead.allChanges.length} changes read match your search`}</h3>
      <p className={shellStyles.hint}>{describeReleasePeriod(accountRead)}</p>
      {accountRead.allChanges.length >= RELEASE_READ_LIMIT && <p className={styles.problem} role="alert">{`Only the first ${RELEASE_READ_LIMIT} changes were read, so some may be missing.`}</p>}
      {accountRead.matchingChanges.length > 0 && <ul className={styles.changeList} aria-label="Matching changes">{renderRows(accountRead.matchingChanges)}</ul>}
      {otherChanges.length > 0 && (
        <details>
          <summary>{`The other ${otherChanges.length} changes read for this period (tick any that belong)`}</summary>
          <ul className={styles.changeList} aria-label="Other changes">{renderRows(otherChanges)}</ul>
        </details>
      )}
    </div>
  );
}

/** The account itself, then the Copilot prompt that turns it into a post. */
function AccountCard({ job, accountRead }: { job: ReleaseAccountJob; accountRead: ReleaseAccountRead }) {
  const includedChanges = accountRead.allChanges.filter((change) => job.includedNumbers.has(change.number));
  const accountText = renderReleaseAccount({ ...accountRead, matchingChanges: includedChanges }, job.readTerms);
  const promptText = buildReleasePostPrompt(accountText, job.readTerms, describeReleasePeriod(accountRead));
  return (
    <>
      <div className={shellStyles.card}>
        <h3 className={shellStyles.cardTitle}>Your account</h3>
        <label className={shellStyles.fieldLabel} htmlFor={ACCOUNT_FIELD_ID}>Ready to copy or save</label>
        <textarea id={ACCOUNT_FIELD_ID} className={`${shellStyles.inputField} ${styles.reportField}`} readOnly value={accountText} />
        <div className={shellStyles.actions}>
          <CopyButton text={accountText} label="Copy the account" fallbackTargetId={ACCOUNT_FIELD_ID} />
          <button type="button" className={shellStyles.secondaryButton} onClick={() => downloadAccount(accountText)}>Save as a file</button>
        </div>
      </div>
      {includedChanges.length > 0 && (
        <div className={shellStyles.card}>
          <h3 className={shellStyles.cardTitle}>Turn it into a post with Copilot (optional)</h3>
          <p className={shellStyles.hint}>Send this to Copilot for a short, upbeat &quot;what we shipped&quot; post built only from the account above.</p>
          <PromptPartsSender promptText={promptText} />
        </div>
      )}
    </>
  );
}

// ── Job ──

/** The "Write up my releases" job. */
export default function ReleaseAccountWizard({ onExit }: WizardJobProps) {
  const job = useReleaseAccountJob();
  return (
    <section aria-label="Write up my releases" className={styles.job}>
      <ResumedJobNotice resumedAgeText={job.resumedAgeText} onStartOver={job.startOver} />
      <SearchCard job={job} />
      {job.accountRead && <ChangeListCard job={job} accountRead={job.accountRead} />}
      {job.accountRead && <AccountCard job={job} accountRead={job.accountRead} />}
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.secondaryButton} onClick={onExit}>Back to home</button>
      </div>
    </section>
  );
}
