// bookmarkSetup.ts — Remembers that this person has put the SNow Wizard bookmark on their bookmarks bar, so Connect
// does not ask again.

import { useCallback, useState } from 'react';

export const BOOKMARK_DONE_STORAGE_KEY = 'snowWizard:bookmarkDone';
const DONE_VALUE = 'yes';

/** Whether the person already said they did the bookmark step (false when storage is unavailable). */
export function readIsBookmarkDone(): boolean {
  try {
    return localStorage.getItem(BOOKMARK_DONE_STORAGE_KEY) === DONE_VALUE;
  } catch {
    return false;
  }
}

/** Remembers the answer; a browser that refuses storage just asks again next time. */
export function saveIsBookmarkDone(isDone: boolean): void {
  try {
    if (isDone) localStorage.setItem(BOOKMARK_DONE_STORAGE_KEY, DONE_VALUE);
    else localStorage.removeItem(BOOKMARK_DONE_STORAGE_KEY);
  } catch {
    // Not remembered; the step is simply shown again next visit.
  }
}

/** The "bookmark is on my bar" answer as state, saved whenever it changes. */
export function useIsBookmarkDone(): [boolean, (isDone: boolean) => void] {
  const [isDone, setIsDone] = useState(readIsBookmarkDone);
  const updateIsDone = useCallback((nextIsDone: boolean) => {
    saveIsBookmarkDone(nextIsDone);
    setIsDone(nextIsDone);
  }, []);
  return [isDone, updateIsDone];
}
