// releaseNotesOutput.test.ts — Proves the release notes read as plain text (grouped by Feature when there is more than
// one), copy as both HTML and text, and are remembered per release so closing the window loses nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReleaseAiAssistTableDocument } from '../../views/SprintDashboard/hooks/releaseAiAssistNotes.ts';
import type { ReleaseNotesGroup } from '../../views/SprintDashboard/hooks/releaseNotesGrouping.ts';
import {
  buildReleaseNotesPlainText, copyReleaseNotes, forgetReleaseNotesDocument, loadReleaseNotesChoice, loadReleaseNotesDocument,
  saveReleaseNotesChoice, saveReleaseNotesDocument,
} from './releaseNotesOutput.ts';

function buildRow(issueKey: string) {
  return {
    issueKey, title: `${issueKey} title`, releaseNote: 'Adds it', customerImpact: 'Faster', technicalDetails: 'API', risks: 'Low',
    validation: 'Regression',
  };
}

const RELEASE_DOCUMENT: ReleaseAiAssistTableDocument = {
  releaseName: '2026.12.17', releaseSummary: 'A small release.', items: [buildRow('ENCUC-1'), buildRow('ENCUC-2')],
};

describe('buildReleaseNotesPlainText', () => {
  it('lists every item under the heading and summary', () => {
    const plainText = buildReleaseNotesPlainText('Transformers 2026.12.17 Release Notes', RELEASE_DOCUMENT, []);
    expect(plainText.startsWith('Transformers 2026.12.17 Release Notes\n\nA small release.')).toBe(true);
    expect(plainText).toContain('ENCUC-1 — ENCUC-1 title');
    expect(plainText).toContain('  Validation: Regression');
  });

  it('files items under their Feature when there is more than one Feature', () => {
    const groups: ReleaseNotesGroup[] = [
      { featureKey: 'DENP-9', featureSummary: 'Online enrollment', narrative: 'Enrollment goes online.', rows: [buildRow('ENCUC-1')] },
      { featureKey: null, featureSummary: '', narrative: '', rows: [buildRow('ENCUC-2')] },
    ];
    const plainText = buildReleaseNotesPlainText('Heading', RELEASE_DOCUMENT, groups);
    expect(plainText).toContain('DENP-9 — Online enrollment\nEnrollment goes online.');
    expect(plainText.indexOf('No Feature')).toBeGreaterThan(plainText.indexOf('ENCUC-1 — '));
  });
});

describe('copyReleaseNotes', () => {
  const originalClipboard = navigator.clipboard;
  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
    vi.unstubAllGlobals();
  });

  it('puts both the table and the text on the clipboard', async () => {
    const writeMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { write: writeMock, writeText: vi.fn() }, configurable: true });
    vi.stubGlobal('ClipboardItem', class {
      readonly parts: Record<string, Blob>;
      constructor(parts: Record<string, Blob>) { this.parts = parts; }
    });

    await copyReleaseNotes('<table></table>', 'plain');

    const copiedItem = writeMock.mock.calls[0][0][0] as { parts: Record<string, Blob> };
    expect(Object.keys(copiedItem.parts)).toEqual(['text/html', 'text/plain']);
  });

  it('falls back to text when the browser has no rich copy', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: writeTextMock }, configurable: true });
    vi.stubGlobal('ClipboardItem', undefined);

    await copyReleaseNotes('<table></table>', 'plain');

    expect(writeTextMock).toHaveBeenCalledWith('plain');
  });
});

describe('release notes memory', () => {
  beforeEach(() => localStorage.clear());

  it('remembers the last project, release and team name', () => {
    expect(loadReleaseNotesChoice()).toEqual({ projectKey: '', versionId: '', teamName: '' });
    saveReleaseNotesChoice({ projectKey: 'ENCUC', versionId: '501', teamName: 'Transformers' });
    expect(loadReleaseNotesChoice()).toEqual({ projectKey: 'ENCUC', versionId: '501', teamName: 'Transformers' });
  });

  it('keeps each release notes apart, and forgets them on request', () => {
    saveReleaseNotesDocument('ENCUC', '501', RELEASE_DOCUMENT);
    expect(loadReleaseNotesDocument('ENCUC', '501')).toEqual(RELEASE_DOCUMENT);
    expect(loadReleaseNotesDocument('ENCUC', '502')).toBeNull();
    forgetReleaseNotesDocument('ENCUC', '501');
    expect(loadReleaseNotesDocument('ENCUC', '501')).toBeNull();
  });
});
