// ReleaseAccountWizard.tsx — The "Write up my releases" job: reads the changes assigned to the user over the last
// three months, keeps the ones about ESI recon (or whatever words the user sets), lets the user tick in or out any
// change, and hands back a readable account plus a Copilot prompt that turns it into a brag post. Read-only.

import { useEffect, useMemo, useState } from 'react';

import { AiPromptParts } from '../../components/AiPromptParts/index.tsx';
import { buildChangeLink } from '../change/createOutcome.ts';
import { installReadOnlySnowTransport } from '../review/readOnlyTransport.ts';
import CopyButton from '../shell/CopyButton.tsx';
import type { WizardJobProps } from '../shell/wizardJobProps.ts';
import { loadSnowUrl } from '../shell/wizardSettings.ts';
import shellStyles from '../shell/WizardShell.module.css';
import {
  buildReleasePostPrompt, DEFAULT_RELEASE_TOPIC_TERMS, parseTopicTerms, readReleaseAccount, RELEASE_READ_LIMIT,
  RELEASE_TOPIC_STORAGE_KEY, RELEASE_WINDOW_MONTHS, renderReleaseAccount, type ReleaseAccountRead, type ReleaseChange,
} from './releaseAccount.ts';
import styles from './ReleaseAccountWizard.module.css';

// ── Words and ids ──

const TERMS_FIELD_ID = 'release-topic-terms';
const ACCOUNT_FIELD_ID = 'release-account-text';
const PROMPT_FIELD_ID = 'release-post-prompt';
const READ_ONLY_NOTICE = 'This only reads ServiceNow — nothing is changed.';
const READ_FAILED_TEXT = 'We couldn\'t read your changes just now. Make sure ServiceNow is connected, then try again.';
const DOWNLOAD_FILE_NAME = 'release-account.md';

// ── State ──

function loadSavedTermsText(): string {
  try {
    return localStorage.getItem(RELEASE_TOPIC_STORAGE_KEY) ?? DEFAULT_RELEASE_TOPIC_TERMS.join(', ');
  } catch {
    return DEFAULT_RELEASE_TOPIC_TERMS.join(', ');
  }
}

function saveTermsText(termsText: string): void {
  try {
    localStorage.setItem(RELEASE_TOPIC_STORAGE_KEY, termsText);
  } catch {
    // Storage can be blocked for a page opened from a file; the words simply are not remembered.
  }
}

/** Everything the job remembers: the topic words, the last read, and which changes the user has ticked in. */
function useReleaseAccountJob() {
  const [termsText, setTermsText] = useState(loadSavedTermsText);
  const [accountRead, setAccountRead] = useState<ReleaseAccountRead | null>(null);
  const [includedNumbers, setIncludedNumbers] = useState<ReadonlySet<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [problemText, setProblemText] = useState<string | null>(null);
  const topicTerms = useMemo(() => parseTopicTerms(termsText), [termsText]);

  // The guard lasts as long as the job is open; its cleanup puts the original connection back on exit.
  useEffect(() => installReadOnlySnowTransport(), []);

  async function findReleases() {
    if (isLoading || topicTerms.length === 0) return;
    setIsLoading(true);
    setProblemText(null);
    saveTermsText(termsText);
    try {
      installReadOnlySnowTransport(); // Re-guards a connection the Wizard replaced after a reconnect.
      const freshRead = await readReleaseAccount(topicTerms);
      setAccountRead(freshRead);
      setIncludedNumbers(new Set(freshRead.matchingChanges.map((change) => change.number)));
    } catch {
      setProblemText(READ_FAILED_TEXT);
    } finally {
      setIsLoading(false);
    }
  }

  function toggleChange(changeNumber: string) {
    setIncludedNumbers((currentNumbers) => {
      const nextNumbers = new Set(currentNumbers);
      if (nextNumbers.has(changeNumber)) nextNumbers.delete(changeNumber);
      else nextNumbers.add(changeNumber);
      return nextNumbers;
    });
  }

  return { termsText, setTermsText, topicTerms, accountRead, includedNumbers, toggleChange, isLoading, problemText, findReleases };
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

/** The topic words and the Find button. */
function TopicCard({ job }: { job: ReleaseAccountJob }) {
  return (
    <div className={shellStyles.card}>
      <p className={shellStyles.hint}>{`Reads every change assigned to you with a planned start in the last ${RELEASE_WINDOW_MONTHS} months, and keeps the ones that mention these words. ${READ_ONLY_NOTICE}`}</p>
      <label className={shellStyles.fieldLabel} htmlFor={TERMS_FIELD_ID}>Keep changes that mention (separate with commas)</label>
      <input
        id={TERMS_FIELD_ID}
        className={shellStyles.inputField}
        value={job.termsText}
        autoComplete="off"
        onChange={(event) => job.setTermsText(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') void job.findReleases(); }}
      />
      <p className={shellStyles.hint}>Capitals, spaces and dashes don&apos;t matter: &quot;ESI recon&quot; also finds &quot;ESI-Recon&quot;, &quot;ESIRecon&quot; and &quot;ESI reconciliation&quot;.</p>
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.primaryButton} disabled={job.isLoading || job.topicTerms.length === 0} onClick={() => { void job.findReleases(); }}>
          {job.isLoading ? 'Reading your changes…' : 'Find my releases'}
        </button>
      </div>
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
      <h3 className={shellStyles.cardTitle}>{`${accountRead.matchingChanges.length} of your ${accountRead.allChanges.length} changes mention ${job.topicTerms.join(', ')}`}</h3>
      {accountRead.allChanges.length >= RELEASE_READ_LIMIT && <p className={styles.problem} role="alert">{`Only the first ${RELEASE_READ_LIMIT} changes were read, so some may be missing.`}</p>}
      {accountRead.matchingChanges.length > 0 && <ul className={styles.changeList} aria-label="Matching changes">{renderRows(accountRead.matchingChanges)}</ul>}
      {otherChanges.length > 0 && (
        <details>
          <summary>{`Your other ${otherChanges.length} changes in the period (tick any that belong)`}</summary>
          <ul className={styles.changeList} aria-label="Other changes">{renderRows(otherChanges)}</ul>
        </details>
      )}
    </div>
  );
}

/** The account itself, then the Copilot prompt that turns it into a post. */
function AccountCard({ job, accountRead }: { job: ReleaseAccountJob; accountRead: ReleaseAccountRead }) {
  const includedChanges = accountRead.allChanges.filter((change) => job.includedNumbers.has(change.number));
  const accountText = renderReleaseAccount({ ...accountRead, matchingChanges: includedChanges }, job.topicTerms);
  const promptText = buildReleasePostPrompt(accountText, job.topicTerms);
  return (
    <>
      <div className={shellStyles.card}>
        <h3 className={shellStyles.cardTitle}>Your account</h3>
        <label className={shellStyles.fieldLabel} htmlFor={ACCOUNT_FIELD_ID}>Ready to copy or save (Markdown)</label>
        <textarea id={ACCOUNT_FIELD_ID} className={`${shellStyles.inputField} ${styles.reportField}`} readOnly value={accountText} />
        <div className={shellStyles.actions}>
          <CopyButton text={accountText} label="Copy the account" fallbackTargetId={ACCOUNT_FIELD_ID} />
          <button type="button" className={shellStyles.secondaryButton} onClick={() => downloadAccount(accountText)}>Save as a file</button>
        </div>
      </div>
      {includedChanges.length > 0 && (
        <div className={shellStyles.card}>
          <h3 className={shellStyles.cardTitle}>Turn it into a post with Copilot (optional)</h3>
          <p className={shellStyles.hint}>Paste this into Copilot for a short, upbeat &quot;what we shipped&quot; post built only from the account above.</p>
          <AiPromptParts promptText={promptText} />
          <textarea id={PROMPT_FIELD_ID} className={`${shellStyles.inputField} ${styles.reportField}`} readOnly value={promptText} aria-label="Copilot prompt" />
          <div className={shellStyles.actions}>
            <CopyButton text={promptText} label="Copy the prompt" fallbackTargetId={PROMPT_FIELD_ID} />
          </div>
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
      <TopicCard job={job} />
      {job.accountRead && <ChangeListCard job={job} accountRead={job.accountRead} />}
      {job.accountRead && <AccountCard job={job} accountRead={job.accountRead} />}
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.secondaryButton} onClick={onExit}>Back to home</button>
      </div>
    </section>
  );
}
