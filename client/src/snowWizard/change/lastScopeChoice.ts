// lastScopeChoice.ts — Remembers the last Jira project (and release) picked on the Scope step, in this browser, so the next change starts there.

/** Where the choice is kept; the same "snowWizard:" family as the Wizard's other browser settings. */
export const LAST_SCOPE_STORAGE_KEY = 'snowWizard:lastScope';

/** The last project key and, when one was picked for it, the release. Both may be empty. */
export interface LastScopeChoice {
  projectKey: string;
  fixVersion: string;
}

const NO_CHOICE: LastScopeChoice = { projectKey: '', fixVersion: '' };

/** The remembered choice, or an empty one when nothing is saved, it is unreadable, or the browser refuses storage. */
export function loadLastScopeChoice(): LastScopeChoice {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LAST_SCOPE_STORAGE_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return NO_CHOICE;
    const { projectKey, fixVersion } = stored as Partial<LastScopeChoice>;
    return { projectKey: typeof projectKey === 'string' ? projectKey : '', fixVersion: typeof fixVersion === 'string' ? fixVersion : '' };
  } catch {
    return NO_CHOICE;
  }
}

/** Remembers a choice. A browser that refuses storage simply forgets, and the next change starts blank. */
export function saveLastScopeChoice(choice: LastScopeChoice): void {
  try {
    localStorage.setItem(LAST_SCOPE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // Nothing to do: remembering is a convenience, never a requirement.
  }
}
