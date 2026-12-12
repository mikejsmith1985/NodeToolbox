// conflictResolution.ts — The CHG's "Conflict Resolution" field (u_conflict_resolution) and the sentence the team
// always puts in it, so every new change starts with it filled in rather than typed by hand each time.

/** ServiceNow's API name for the "Conflict Resolution" text box under Description on the CHG form. */
export const CONFLICT_RESOLUTION_FIELD_NAME = 'u_conflict_resolution';

/** The team's standard wording (owner, 2026-12-12). Every new change starts with it; it stays editable. */
export const DEFAULT_CONFLICT_RESOLUTION_TEXT =
  'This is an isolated change and will not impact any other scheduled changes during this window.';

/** A loaded change's own wording, or the standard wording when the change left the field empty. */
export function readConflictResolutionOrDefault(recordText: string): string {
  return recordText.trim() === '' ? DEFAULT_CONFLICT_RESOLUTION_TEXT : recordText;
}
