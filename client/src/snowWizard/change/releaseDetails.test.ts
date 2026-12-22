// releaseDetails.test.ts — Proves pasted release details stay in one marked section of the Implementation tasks only.

import { describe, expect, it } from 'vitest';

import { readBackoutSectionFromDescription, upsertBackoutSection } from '../../views/SnowHub/chgFormula/ctaskReviewRecord.ts';
import { listMissingReleaseDetailsUpdates, readChangeReleaseDetails, readReleaseDetails, removeReleaseDetails, upsertReleaseDetails } from './releaseDetails.ts';

const NO_EXISTING_TASKS: ReadonlySet<string> = new Set();
const PASTED = 'Repo\tTag\npayments\tv1.5.0';

describe('the release details section', () => {
  it('reads back exactly what was typed, line breaks and spaces included', () => {
    for (const typedText of [PASTED, 'one\n', 'one\n\n', '\none ', 'cost $& $1']) {
      expect(readReleaseDetails(upsertReleaseDetails('Deploy it', typedText))).toBe(typedText);
    }
  });

  it('replaces an earlier paste and keeps the instructions and the backout plan', () => {
    const withBackout = upsertBackoutSection(upsertReleaseDetails('Deploy it', 'old'), 'Re-run v1.4.0');
    const updated = upsertReleaseDetails(withBackout, PASTED);
    expect(updated).toContain('Deploy it');
    expect(updated).not.toContain('old');
    expect(readReleaseDetails(updated)).toBe(PASTED);
    expect(readBackoutSectionFromDescription(updated)).toBe('Re-run v1.4.0');
  });

  it('is taken out by empty text, leaving other descriptions untouched', () => {
    expect(upsertReleaseDetails(upsertReleaseDetails('Deploy it', PASTED), ' ')).toBe('Deploy it');
    expect(removeReleaseDetails('Deploy it\n')).toBe('Deploy it\n');
  });
});

describe('the change’s Implementation tasks', () => {
  const pastedTask = { id: 'first', changeTaskType: 'implementation', description: upsertReleaseDetails('', PASTED) };
  const laterTask = { id: 'later', changeTaskType: 'Implementation', description: 'Liquibase' };
  const checkoutTask = { id: 'checkout', changeTaskType: 'review', description: '' };

  it('gives a later Implementation task the same details, and no other task', () => {
    const updates = listMissingReleaseDetailsUpdates([pastedTask, laterTask, checkoutTask], NO_EXISTING_TASKS);
    expect(updates).toEqual([{ taskId: 'later', description: upsertReleaseDetails('Liquibase', PASTED) }]);
  });

  it('does nothing before a paste, or to a task already in ServiceNow', () => {
    expect(readChangeReleaseDetails([laterTask])).toBe('');
    expect(listMissingReleaseDetailsUpdates([laterTask], NO_EXISTING_TASKS)).toEqual([]);
    expect(listMissingReleaseDetailsUpdates([pastedTask, laterTask], new Set(['later']))).toEqual([]);
  });
});
