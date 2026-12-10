// releaseNotesOutput.ts — What the "Write release notes" job hands back and remembers: the notes as plain text (for a
// chat or a ticket), the copy that puts the email-ready table and that text on the clipboard together, and the
// per-release memory that keeps a pasted reply when the Wizard window is closed.

import type { ReleaseAiAssistTableDocument, ReleaseAiAssistTableRow } from '../../views/SprintDashboard/hooks/releaseAiAssistNotes.ts';
import { describeGroupHeading, isGroupingWorthShowing, type ReleaseNotesGroup } from '../../views/SprintDashboard/hooks/releaseNotesGrouping.ts';

// ── Storage keys ──

/** The project, release and team name last used, so the job opens where the user left it. */
export const RELEASE_NOTES_CHOICE_STORAGE_KEY = 'snowWizard:releaseNotesChoice';
/** Each release's read reply is kept under this prefix plus project and version id. */
const RELEASE_NOTES_DOCUMENT_STORAGE_PREFIX = 'snowWizard:releaseNotes:';

// ── Plain text ──

function describeRow(releaseRow: ReleaseAiAssistTableRow): string {
  return [
    `${releaseRow.issueKey} — ${releaseRow.title}`,
    `  Release note: ${releaseRow.releaseNote}`,
    `  Customer impact: ${releaseRow.customerImpact}`,
    `  Technical details: ${releaseRow.technicalDetails}`,
    `  Risks: ${releaseRow.risks}`,
    `  Validation: ${releaseRow.validation}`,
  ].join('\n');
}

function describeGroup(group: ReleaseNotesGroup): string {
  const headingLines = [describeGroupHeading(group), ...(group.narrative === '' ? [] : [group.narrative])];
  return [...headingLines, '', ...group.rows.map(describeRow)].join('\n');
}

/**
 * The release notes as plain text, laid out like the table: heading, summary, then each item (under its Feature when
 * there is more than one Feature to tell apart). Pasted where HTML is not accepted, such as a ServiceNow field.
 */
export function buildReleaseNotesPlainText(
  heading: string,
  releaseDocument: ReleaseAiAssistTableDocument,
  groups: readonly ReleaseNotesGroup[],
): string {
  const bodySections = isGroupingWorthShowing(groups)
    ? groups.map(describeGroup)
    : releaseDocument.items.map(describeRow);
  return [heading, '', releaseDocument.releaseSummary, '', bodySections.join('\n\n')].join('\n');
}

// ── Clipboard ──

/**
 * Puts the notes on the clipboard as both an email-ready HTML table and plain text, so Outlook pastes the table and
 * a plain field pastes the text. A browser without rich copy gets the text alone. Throws when copying is blocked.
 */
export async function copyReleaseNotes(htmlMarkup: string, plainText: string): Promise<void> {
  if (!navigator.clipboard) throw new Error('This browser blocks copying from this page.');
  if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard.write !== 'function') {
    await navigator.clipboard.writeText(plainText);
    return;
  }
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([htmlMarkup], { type: 'text/html' }),
    'text/plain': new Blob([plainText], { type: 'text/plain' }),
  })]);
}

// ── Memory ──

/** The choices the job remembers between visits. */
export interface ReleaseNotesChoice {
  projectKey: string;
  versionId: string;
  teamName: string;
}

const EMPTY_CHOICE: ReleaseNotesChoice = { projectKey: '', versionId: '', teamName: '' };

/** The last choices, or empty ones when nothing was saved or storage is blocked. */
export function loadReleaseNotesChoice(): ReleaseNotesChoice {
  try {
    const savedText = localStorage.getItem(RELEASE_NOTES_CHOICE_STORAGE_KEY);
    return savedText ? { ...EMPTY_CHOICE, ...(JSON.parse(savedText) as Partial<ReleaseNotesChoice>) } : EMPTY_CHOICE;
  } catch {
    return EMPTY_CHOICE;
  }
}

export function saveReleaseNotesChoice(choice: ReleaseNotesChoice): void {
  try {
    localStorage.setItem(RELEASE_NOTES_CHOICE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // Storage can be blocked for a page opened from a file; the choice simply is not remembered.
  }
}

function buildDocumentStorageKey(projectKey: string, versionId: string): string {
  return `${RELEASE_NOTES_DOCUMENT_STORAGE_PREFIX}${projectKey}:${versionId}`;
}

/** The notes last read for this release, or null when none were kept. */
export function loadReleaseNotesDocument(projectKey: string, versionId: string): ReleaseAiAssistTableDocument | null {
  try {
    const savedText = localStorage.getItem(buildDocumentStorageKey(projectKey, versionId));
    if (!savedText) return null;
    const savedDocument = JSON.parse(savedText) as ReleaseAiAssistTableDocument;
    return Array.isArray(savedDocument.items) ? savedDocument : null;
  } catch {
    return null;
  }
}

export function saveReleaseNotesDocument(projectKey: string, versionId: string, releaseDocument: ReleaseAiAssistTableDocument): void {
  try {
    localStorage.setItem(buildDocumentStorageKey(projectKey, versionId), JSON.stringify(releaseDocument));
  } catch {
    // Without storage the notes still show; they are only lost when the window closes.
  }
}

export function forgetReleaseNotesDocument(projectKey: string, versionId: string): void {
  try {
    localStorage.removeItem(buildDocumentStorageKey(projectKey, versionId));
  } catch {
    // Nothing was kept, so there is nothing to forget.
  }
}
