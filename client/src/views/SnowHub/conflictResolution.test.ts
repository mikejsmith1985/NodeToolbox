// conflictResolution.test.ts — Proves a loaded change keeps its own Conflict Resolution and an empty one gets the standard wording.

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFLICT_RESOLUTION_TEXT, readConflictResolutionOrDefault } from './conflictResolution.ts';

describe('readConflictResolutionOrDefault', () => {
  it('keeps the change\'s own wording', () => {
    expect(readConflictResolutionOrDefault('No conflict, the changes are all for one team.')).toBe('No conflict, the changes are all for one team.');
  });

  it('fills an empty or blank field with the standard wording', () => {
    expect(readConflictResolutionOrDefault('')).toBe(DEFAULT_CONFLICT_RESOLUTION_TEXT);
    expect(readConflictResolutionOrDefault('   ')).toBe(DEFAULT_CONFLICT_RESOLUTION_TEXT);
  });
});
