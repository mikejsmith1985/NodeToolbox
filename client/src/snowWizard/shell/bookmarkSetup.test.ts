// bookmarkSetup.test.ts — Proves the "bookmark is done" answer is remembered and can be taken back.

import { renderHook, act } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { BOOKMARK_DONE_STORAGE_KEY, readIsBookmarkDone, saveIsBookmarkDone, useIsBookmarkDone } from './bookmarkSetup.ts';

afterEach(() => localStorage.removeItem(BOOKMARK_DONE_STORAGE_KEY));

describe('bookmarkSetup', () => {
  it('starts not done, remembers done, and forgets it again', () => {
    expect(readIsBookmarkDone()).toBe(false);
    saveIsBookmarkDone(true);
    expect(readIsBookmarkDone()).toBe(true);
    saveIsBookmarkDone(false);
    expect(readIsBookmarkDone()).toBe(false);
  });

  it('the hook starts from storage and saves changes', () => {
    saveIsBookmarkDone(true);
    const { result } = renderHook(() => useIsBookmarkDone());
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(readIsBookmarkDone()).toBe(false);
  });
});
