// ReleaseNotesWizard.test.tsx — Proves the release notes job lists the chosen project's unreleased releases, builds the
// Copilot prompt from the release it reads, turns a pasted reply into Feature-grouped notes (or hands back a
// follow-up when rows are missing), and remembers the notes per release.

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchUnreleasedVersions } from '../../views/SprintDashboard/releaseDocument/releaseDocumentJira.ts';
import { loadJiraProjects } from '../prb/prbLookups.ts';
import { gatherReleaseNotes, type GatheredRelease } from './releaseNotesGather.ts';
import { loadReleaseNotesDocument, saveReleaseNotesChoice } from './releaseNotesOutput.ts';
import ReleaseNotesWizard from './ReleaseNotesWizard.tsx';
import { copyEveryPromptPart } from '../shell/promptPartsTestSupport.ts';

vi.mock('../prb/prbLookups.ts', () => ({ loadJiraProjects: vi.fn() }));
vi.mock('../../views/SprintDashboard/releaseDocument/releaseDocumentJira.ts', () => ({ fetchUnreleasedVersions: vi.fn() }));
vi.mock('./releaseNotesGather.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./releaseNotesGather.ts')>()),
  gatherReleaseNotes: vi.fn(),
}));

const VERSION = { id: '501', name: '2026.12.17', releaseDate: '2026-12-17', pageTitle: '2026Dec17' };

function buildPromptIssue(issueKey: string, featureKey: string | null) {
  return {
    issueKey, summary: `${issueKey} summary`, statusName: 'Done', assigneeName: 'Dana', priorityName: 'High', issueTypeName: 'Story',
    description: 'What it does', acceptanceCriteria: null, featureKey, featureSummary: featureKey ? 'Online enrollment' : '',
  };
}

const GATHERED_RELEASE: GatheredRelease = {
  promptInput: {
    projectKey: 'ENCUC', releaseName: '2026.12.17', releaseDate: '2026-12-17', daysLeft: 7, completionPercentage: 50,
    doneCount: 1, progressCount: 0, todoCount: 1, issues: [buildPromptIssue('ENCUC-1', 'DENP-9'), buildPromptIssue('ENCUC-2', null)],
  },
  featureKeyByIssueKey: new Map([['ENCUC-1', 'DENP-9'], ['ENCUC-2', null]]),
  featureAttributionByIssueKey: new Map(),
  featureSummaryByKey: new Map([['DENP-9', 'Online enrollment']]),
  totalIssueCount: 2,
};

/** Copilot's reply in the prompt's own form: the summary line, then the items and Features tables. */
function buildFilledReply(issueKeys: string[]): string {
  return [
    'RELEASE_SUMMARY: Enrollment goes online.',
    '| Issue key | Title | Release note | Customer impact | Technical details | Risks | Validation |',
    '|---|---|---|---|---|---|---|',
    ...issueKeys.map((issueKey) => `| ${issueKey} | Title ${issueKey} | Note ${issueKey} | Impact | Tech | Risk | Checked |`),
    '',
    '| Feature key | Narrative |',
    '|---|---|',
    '| DENP-9 | Online enrollment arrives. |',
  ].join('\n');
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(loadJiraProjects).mockResolvedValue([{ id: '1', key: 'ENCUC', name: 'Enrollment' }] as never);
  vi.mocked(fetchUnreleasedVersions).mockResolvedValue([VERSION]);
  vi.mocked(gatherReleaseNotes).mockResolvedValue(GATHERED_RELEASE);
  saveReleaseNotesChoice({ projectKey: 'ENCUC', versionId: '501', teamName: 'Transformers' });
});

async function openAndReadRelease() {
  render(<ReleaseNotesWizard onExit={vi.fn()} />);
  await screen.findByRole('option', { name: '2026.12.17 (2026-12-17)' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Read the release' })); });
}

async function pasteReply(replyText: string) {
  fireEvent.change(screen.getByLabelText('Copilot\'s whole reply'), { target: { value: replyText } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make the release notes' })); });
}

describe('ReleaseNotesWizard', () => {
  it('lists the chosen project\'s unreleased releases and reads the chosen one', async () => {
    await openAndReadRelease();
    expect(fetchUnreleasedVersions).toHaveBeenCalledWith('ENCUC');
    expect(vi.mocked(gatherReleaseNotes).mock.calls[0].slice(0, 2)).toEqual(['ENCUC', VERSION]);
  });

  it('builds the Copilot prompt from every item read', async () => {
    await openAndReadRelease();
    const promptText = await copyEveryPromptPart();
    expect(promptText).toContain('Issue Key: ENCUC-1');
    expect(promptText).toContain('Issue Key: ENCUC-2');
    expect(screen.getByText(/2 items read/)).toBeTruthy();
  });

  it('warns when the release holds more items than were read', async () => {
    vi.mocked(gatherReleaseNotes).mockResolvedValue({ ...GATHERED_RELEASE, totalIssueCount: 140 });
    await openAndReadRelease();
    expect(screen.getByRole('alert').textContent).toContain('holds 140 items');
  });

  it('turns a complete reply into notes grouped by Feature, headed by team and release, and remembers them', async () => {
    await openAndReadRelease();
    await pasteReply(buildFilledReply(['ENCUC-1', 'ENCUC-2']));

    expect(screen.getByRole('heading', { name: '4. Transformers 2026.12.17 Release Notes' })).toBeTruthy();
    const notesTable = screen.getByRole('table');
    expect(within(notesTable).getByText(/DENP-9 — Online enrollment/)).toBeTruthy();
    expect(within(notesTable).getByText('No Feature')).toBeTruthy();
    expect(within(notesTable).getByText('Note ENCUC-1')).toBeTruthy();
    expect(loadReleaseNotesDocument('ENCUC', '501')?.items).toHaveLength(2);
  });

  it('hands back a follow-up for the same chat when rows are left out', async () => {
    await openAndReadRelease();
    await pasteReply(buildFilledReply(['ENCUC-1']));

    const followUpText = (screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value;
    expect(followUpText).toContain('ENCUC-2');
    expect(within(screen.getByRole('table')).queryByText('ENCUC-2')).toBeNull();
  });

  it('shows the notes kept from an earlier visit as soon as the release is read again', async () => {
    await openAndReadRelease();
    await pasteReply(buildFilledReply(['ENCUC-1', 'ENCUC-2']));
    cleanup();

    await openAndReadRelease();
    expect(screen.getByRole('table')).toBeTruthy();
  });
});
