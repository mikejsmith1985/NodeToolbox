// ReleaseNotesWizard.tsx — The "Write release notes" job: pick a Jira project and one of its unreleased releases
// (fixVersions), copy a Copilot prompt built from that release's items, paste Copilot's reply back, and get release
// notes grouped by Feature that copy straight into an email. Read-only: nothing in Jira or ServiceNow is changed.
//
// The same release notes as the Team Dashboard's Releases tab, moved here so they can be made without Toolbox
// running. Prompt, reply form, follow-up, grouping and the email table are that tab's own code; only the release
// reading (releaseNotesGather.ts) and this screen are new.

import { useEffect, useMemo, useState } from 'react';

import { AiPromptParts } from '../../components/AiPromptParts/index.tsx';
import { jiraGet } from '../../services/jiraApi.ts';
import type { JiraProject } from '../../types/jira.ts';
import { loadConfiguredFeatureLinkFieldId } from '../../utils/featureLink.ts';
import {
  buildReleaseAiAssistPrompt, buildReleaseAiAssistReplyExpectation, buildReleaseNotesHeading, buildReleaseNotesHtml,
  readReleaseAiAssistReply, type ReleaseAiAssistTableDocument,
} from '../../views/SprintDashboard/hooks/releaseAiAssistNotes.ts';
import { describeAttributionRoute } from '../../views/SprintDashboard/hooks/releaseFeatureAttribution.ts';
import { describeGroupHeading, groupReleaseRowsByFeature, isGroupingWorthShowing, type ReleaseNotesGroup } from '../../views/SprintDashboard/hooks/releaseNotesGrouping.ts';
import { fetchUnreleasedVersions, type ReleaseVersionOption } from '../../views/SprintDashboard/releaseDocument/releaseDocumentJira.ts';
import { loadJiraProjects } from '../prb/prbLookups.ts';
import CopyButton from '../shell/CopyButton.tsx';
import ProjectKeyPicker from '../shell/ProjectKeyPicker.tsx';
import type { WizardJobProps } from '../shell/wizardJobProps.ts';
import shellStyles from '../shell/WizardShell.module.css';
import { gatherReleaseNotes, RELEASE_NOTES_READ_LIMIT, type GatheredRelease } from './releaseNotesGather.ts';
import {
  buildReleaseNotesPlainText, copyReleaseNotes, forgetReleaseNotesDocument, loadReleaseNotesChoice, loadReleaseNotesDocument,
  saveReleaseNotesChoice, saveReleaseNotesDocument, type ReleaseNotesChoice,
} from './releaseNotesOutput.ts';
import styles from './ReleaseNotesWizard.module.css';

// ── Words and ids ──

const VERSION_FIELD_ID = 'release-notes-version';
const TEAM_FIELD_ID = 'release-notes-team';
const PROMPT_FIELD_ID = 'release-notes-prompt';
const REPLY_FIELD_ID = 'release-notes-reply';
const FOLLOW_UP_FIELD_ID = 'release-notes-follow-up';
const READ_ONLY_NOTICE = 'This only reads Jira — nothing is changed.';
const PROJECTS_FAILED_TEXT = 'We couldn\'t read your Jira projects. Make sure Jira is connected, then go back and try again.';
const VERSIONS_FAILED_TEXT = 'We couldn\'t read this project\'s releases. Make sure Jira is connected, then pick the project again.';
const RELEASE_FAILED_TEXT = 'We couldn\'t read this release from Jira. Make sure Jira is connected, then try again.';
const COPIED_TEXT = 'Copied ✓ — paste into your email';
const COPY_BLOCKED_TEXT = 'Copying was blocked. Use "Copy as text" or "Save as a file" instead.';
const DOWNLOAD_FILE_EXTENSION = '.html';

// ── State ──

/** One project's releases as read, kept with the project they belong to so a stale read is never shown. */
interface VersionsRead {
  projectKey: string;
  versions: ReleaseVersionOption[];
  hasFailed: boolean;
}

/** Jira's projects and the chosen project's unreleased releases. */
function useReleaseChoices(choice: ReleaseNotesChoice) {
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [hasProjectsFailed, setHasProjectsFailed] = useState(false);
  const [versionsRead, setVersionsRead] = useState<VersionsRead | null>(null);

  useEffect(() => {
    loadJiraProjects()
      .then(setProjects)
      .catch(() => setHasProjectsFailed(true))
      .finally(() => setIsLoadingProjects(false));
  }, []);

  useEffect(() => {
    const projectKey = choice.projectKey;
    if (projectKey === '') return;
    fetchUnreleasedVersions(projectKey)
      .then((versions) => setVersionsRead({ projectKey, versions, hasFailed: false }))
      .catch(() => setVersionsRead({ projectKey, versions: [], hasFailed: true }));
  }, [choice.projectKey]);

  // Loading is derived, not stored: the releases shown are only ever the chosen project's own.
  const isCurrentRead = versionsRead !== null && versionsRead.projectKey === choice.projectKey;
  const isLoadingVersions = choice.projectKey !== '' && !isCurrentRead;
  const versions = isCurrentRead ? versionsRead.versions : [];
  const problemText = hasProjectsFailed ? PROJECTS_FAILED_TEXT : isCurrentRead && versionsRead.hasFailed ? VERSIONS_FAILED_TEXT : null;
  return { projects, isLoadingProjects, versions, isLoadingVersions, problemText };
}

/** Everything the job remembers: the choices, the release read, the pasted reply and the notes read from it. */
function useReleaseNotesJob() {
  const [choice, setChoice] = useState<ReleaseNotesChoice>(loadReleaseNotesChoice);
  const releaseChoices = useReleaseChoices(choice);
  const [gatheredRelease, setGatheredRelease] = useState<GatheredRelease | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [readProblemText, setReadProblemText] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyMessage, setReplyMessage] = useState<string | null>(null);
  const [followUpPrompt, setFollowUpPrompt] = useState('');
  const [releaseDocument, setReleaseDocument] = useState<ReleaseAiAssistTableDocument | null>(null);
  const chosenVersion = releaseChoices.versions.find((version) => version.id === choice.versionId) ?? null;

  function updateChoice(choiceChanges: Partial<ReleaseNotesChoice>) {
    setChoice((currentChoice) => {
      const nextChoice = { ...currentChoice, ...choiceChanges };
      saveReleaseNotesChoice(nextChoice);
      return nextChoice;
    });
    // A different release means a different prompt; what was read for the old one no longer applies.
    if (choiceChanges.projectKey !== undefined || choiceChanges.versionId !== undefined) {
      setGatheredRelease(null);
      setReleaseDocument(null);
      setReplyText('');
      setReplyMessage(null);
      setFollowUpPrompt('');
    }
  }

  async function readRelease() {
    if (!chosenVersion || isReading) return;
    setIsReading(true);
    setReadProblemText(null);
    try {
      const freshRelease = await gatherReleaseNotes(choice.projectKey, chosenVersion, loadConfiguredFeatureLinkFieldId(), jiraGet, new Date());
      setGatheredRelease(freshRelease);
      setReleaseDocument(loadReleaseNotesDocument(choice.projectKey, chosenVersion.id));
    } catch {
      setReadProblemText(RELEASE_FAILED_TEXT);
    } finally {
      setIsReading(false);
    }
  }

  function readReply() {
    if (!gatheredRelease || !chosenVersion) return;
    const replyReading = readReleaseAiAssistReply(replyText, buildReleaseAiAssistReplyExpectation(gatheredRelease.promptInput));
    setReplyMessage(replyReading.message);
    setFollowUpPrompt(replyReading.followUpPrompt);
    if (!replyReading.document) return;
    setReleaseDocument(replyReading.document);
    saveReleaseNotesDocument(choice.projectKey, chosenVersion.id, replyReading.document);
  }

  function startAgain() {
    if (chosenVersion) forgetReleaseNotesDocument(choice.projectKey, chosenVersion.id);
    setReleaseDocument(null);
    setReplyText('');
    setReplyMessage(null);
    setFollowUpPrompt('');
  }

  return {
    choice, updateChoice, ...releaseChoices, chosenVersion, gatheredRelease, isReading, readProblemText, readRelease,
    replyText, setReplyText, replyMessage, followUpPrompt, readReply, releaseDocument, startAgain,
  };
}

type ReleaseNotesJob = ReturnType<typeof useReleaseNotesJob>;

function downloadNotes(fileName: string, htmlMarkup: string): void {
  const notesBlob = new Blob([`<!doctype html><html><head><meta charset="utf-8"></head><body>${htmlMarkup}</body></html>`], { type: 'text/html' });
  const downloadUrl = URL.createObjectURL(notesBlob);
  const downloadLink = document.createElement('a');
  downloadLink.href = downloadUrl;
  downloadLink.download = fileName;
  downloadLink.click();
  URL.revokeObjectURL(downloadUrl);
}

// ── Pieces ──

function describeVersion(version: ReleaseVersionOption): string {
  return version.releaseDate ? `${version.name} (${version.releaseDate})` : `${version.name} (no date)`;
}

/** Step 1: the project, the release and the team name for the heading. */
function ReleaseChoiceCard({ job }: { job: ReleaseNotesJob }) {
  const hasNoVersions = job.choice.projectKey !== '' && !job.isLoadingVersions && job.versions.length === 0 && !job.problemText;
  return (
    <div className={shellStyles.card}>
      <h3 className={shellStyles.cardTitle}>1. Pick the release</h3>
      <p className={shellStyles.hint}>{`Release notes for one upcoming Jira release, the same as Toolbox's Team Dashboard makes. ${READ_ONLY_NOTICE}`}</p>
      <ProjectKeyPicker id="release-notes-project" projects={job.projects} value={job.choice.projectKey} isLoading={job.isLoadingProjects}
        onChoose={(projectKey) => job.updateChoice({ projectKey, versionId: '' })} />
      <label className={shellStyles.fieldLabel} htmlFor={VERSION_FIELD_ID}>Release (unreleased fixVersions, soonest first)</label>
      <select id={VERSION_FIELD_ID} className={shellStyles.inputField} value={job.choice.versionId} disabled={job.isLoadingVersions || job.versions.length === 0}
        onChange={(event) => job.updateChoice({ versionId: event.target.value })}>
        <option value="">{job.isLoadingVersions ? 'Reading releases…' : 'Choose a release'}</option>
        {job.versions.map((version) => <option key={version.id} value={version.id}>{describeVersion(version)}</option>)}
      </select>
      {hasNoVersions && <p className={shellStyles.hint} role="status">This project has no unreleased releases.</p>}
      <label className={shellStyles.fieldLabel} htmlFor={TEAM_FIELD_ID}>Team name for the heading (optional)</label>
      <input id={TEAM_FIELD_ID} className={shellStyles.inputField} value={job.choice.teamName} autoComplete="off"
        onChange={(event) => job.updateChoice({ teamName: event.target.value })} />
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.primaryButton} disabled={!job.chosenVersion || job.isReading} onClick={() => { void job.readRelease(); }}>
          {job.isReading ? 'Reading the release…' : 'Read the release'}
        </button>
      </div>
      {job.problemText && <p className={styles.problem} role="alert">{job.problemText}</p>}
      {job.readProblemText && <p className={styles.problem} role="alert">{job.readProblemText}</p>}
    </div>
  );
}

/** Step 2: what was read, and the Copilot prompt. */
function PromptCard({ gatheredRelease }: { gatheredRelease: GatheredRelease }) {
  const promptText = useMemo(() => buildReleaseAiAssistPrompt(gatheredRelease.promptInput), [gatheredRelease]);
  const { promptInput, totalIssueCount } = gatheredRelease;
  const readCount = promptInput.issues.length;
  return (
    <div className={shellStyles.card}>
      <h3 className={shellStyles.cardTitle}>2. Ask Copilot</h3>
      <p className={shellStyles.hint}>{`${readCount} items read: ✅ ${promptInput.doneCount} done · 🔄 ${promptInput.progressCount} in progress · ⬜ ${promptInput.todoCount} to do.`}</p>
      {totalIssueCount > readCount && <p className={styles.problem} role="alert">{`This release holds ${totalIssueCount} items; only the first ${RELEASE_NOTES_READ_LIMIT} were read.`}</p>}
      <p className={shellStyles.hint}>Copy this into a new Copilot chat. It ends with a form for Copilot to fill in, one row per item.</p>
      <AiPromptParts promptText={promptText} />
      <textarea id={PROMPT_FIELD_ID} className={`${shellStyles.inputField} ${styles.textBox}`} readOnly value={promptText} aria-label="Copilot prompt" />
      <div className={shellStyles.actions}>
        <CopyButton text={promptText} label="Copy the prompt" fallbackTargetId={PROMPT_FIELD_ID} />
      </div>
    </div>
  );
}

/** Step 3: the pasted reply, and a follow-up for the same chat when rows were left out. */
function ReplyCard({ job }: { job: ReleaseNotesJob }) {
  return (
    <div className={shellStyles.card}>
      <h3 className={shellStyles.cardTitle}>3. Paste Copilot&apos;s reply</h3>
      <label className={shellStyles.fieldLabel} htmlFor={REPLY_FIELD_ID}>Copilot&apos;s whole reply</label>
      <textarea id={REPLY_FIELD_ID} className={`${shellStyles.inputField} ${styles.textBox}`} value={job.replyText} onChange={(event) => job.setReplyText(event.target.value)} />
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.primaryButton} disabled={job.replyText.trim() === ''} onClick={job.readReply}>Make the release notes</button>
      </div>
      {job.replyMessage && <p className={styles.problem} role="alert">{job.replyMessage}</p>}
      {job.followUpPrompt !== '' && (
        <>
          <label className={shellStyles.fieldLabel} htmlFor={FOLLOW_UP_FIELD_ID}>Follow-up for the same Copilot chat</label>
          <textarea id={FOLLOW_UP_FIELD_ID} className={`${shellStyles.inputField} ${styles.textBox}`} readOnly value={job.followUpPrompt} />
          <div className={shellStyles.actions}>
            <CopyButton text={job.followUpPrompt} label="Copy the follow-up" fallbackTargetId={FOLLOW_UP_FIELD_ID} />
          </div>
        </>
      )}
    </div>
  );
}

/** One table row; an item placed through a linked story says how, so the placement can be checked. */
function NotesRow({ row, gatheredRelease }: { row: ReleaseAiAssistTableDocument['items'][number]; gatheredRelease: GatheredRelease }) {
  const attributionRoute = describeAttributionRoute(gatheredRelease.featureAttributionByIssueKey.get(row.issueKey));
  return (
    <tr>
      <td><strong>{row.issueKey}</strong><br />{row.title}{attributionRoute ? <span className={shellStyles.hint}><br />{attributionRoute}</span> : null}</td>
      <td>{row.releaseNote}</td>
      <td>{row.customerImpact}</td>
      <td>{row.technicalDetails}</td>
      <td>{row.risks}</td>
      <td>{row.validation}</td>
    </tr>
  );
}

const NOTES_COLUMN_LABELS = ['Release item', 'Release note', 'Customer impact', 'Technical details', 'Risks', 'Validation'];

function NotesTable({ releaseDocument, groups, gatheredRelease }: { releaseDocument: ReleaseAiAssistTableDocument; groups: ReleaseNotesGroup[]; gatheredRelease: GatheredRelease }) {
  const renderRows = (rows: ReleaseAiAssistTableDocument['items']) => rows.map((row) => <NotesRow key={row.issueKey} row={row} gatheredRelease={gatheredRelease} />);
  return (
    <div className={styles.tableScroll}>
      <table className={styles.notesTable}>
        <thead><tr>{NOTES_COLUMN_LABELS.map((columnLabel) => <th key={columnLabel}>{columnLabel}</th>)}</tr></thead>
        <tbody>
          {isGroupingWorthShowing(groups)
            ? groups.map((group) => [
              <tr key={`group-${group.featureKey ?? 'none'}`} className={styles.groupRow}>
                <td colSpan={NOTES_COLUMN_LABELS.length}>{describeGroupHeading(group)}{group.narrative && <span className={styles.groupNarrative}>{group.narrative}</span>}</td>
              </tr>,
              ...renderRows(group.rows),
            ])
            : renderRows(releaseDocument.items)}
        </tbody>
      </table>
    </div>
  );
}

/** Step 4: the notes, grouped from Jira's own Feature links (never from what Copilot said), ready to copy. */
function NotesCard({ job, gatheredRelease, releaseDocument }: { job: ReleaseNotesJob; gatheredRelease: GatheredRelease; releaseDocument: ReleaseAiAssistTableDocument }) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const narrativeByFeatureKey = new Map((releaseDocument.featureNarratives ?? []).map((featureNarrative) => [featureNarrative.featureKey, featureNarrative.narrative]));
  const groups = groupReleaseRowsByFeature(releaseDocument.items, gatheredRelease.featureKeyByIssueKey, gatheredRelease.featureSummaryByKey, narrativeByFeatureKey);
  const heading = buildReleaseNotesHeading(job.choice.teamName, gatheredRelease.promptInput.releaseName);
  const htmlMarkup = buildReleaseNotesHtml(heading, releaseDocument, groups);
  const plainText = buildReleaseNotesPlainText(heading, releaseDocument, groups);

  async function handleCopy() {
    try {
      await copyReleaseNotes(htmlMarkup, plainText);
      setCopyFeedback(COPIED_TEXT);
    } catch {
      setCopyFeedback(COPY_BLOCKED_TEXT);
    }
  }

  return (
    <div className={shellStyles.card}>
      <h3 className={shellStyles.cardTitle}>{`4. ${heading}`}</h3>
      <p className={shellStyles.hint}>{releaseDocument.releaseSummary}</p>
      <NotesTable releaseDocument={releaseDocument} groups={groups} gatheredRelease={gatheredRelease} />
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.primaryButton} onClick={() => { void handleCopy(); }}>Copy the release notes</button>
        <CopyButton text={plainText} label="Copy as text" />
        <button type="button" className={shellStyles.secondaryButton} onClick={() => downloadNotes(`${heading}${DOWNLOAD_FILE_EXTENSION}`, htmlMarkup)}>Save as a file</button>
        <button type="button" className={shellStyles.secondaryButton} onClick={job.startAgain}>Start these notes again</button>
      </div>
      {copyFeedback && <p className={shellStyles.hint} role="status">{copyFeedback}</p>}
    </div>
  );
}

// ── Job ──

/** The "Write release notes" job. */
export default function ReleaseNotesWizard({ onExit }: WizardJobProps) {
  const job = useReleaseNotesJob();
  return (
    <section aria-label="Write release notes" className={styles.job}>
      <ReleaseChoiceCard job={job} />
      {job.gatheredRelease && <PromptCard gatheredRelease={job.gatheredRelease} />}
      {job.gatheredRelease && <ReplyCard job={job} />}
      {job.gatheredRelease && job.releaseDocument && <NotesCard job={job} gatheredRelease={job.gatheredRelease} releaseDocument={job.releaseDocument} />}
      <div className={shellStyles.actions}>
        <button type="button" className={shellStyles.secondaryButton} onClick={onExit}>Back to home</button>
      </div>
    </section>
  );
}
