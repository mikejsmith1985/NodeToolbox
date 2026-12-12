// createdChangeSync.ts — Which of a new change's created CHGs hold something not yet saved to ServiceNow, and the one
// way such work is saved to them: each fix as soon as it is made, and anything left over from the last step.
//
// Owner decision (Dec 12): once the changes exist, every fix is written to ServiceNow straight away, so the job has
// one finish line instead of a final "Save" that could be forgotten. To know what is unsaved without asking
// ServiceNow, the job remembers, per change, a fingerprint of what it last wrote (the very payload the save sends, and
// that change's own task cards) plus the tracked values ServiceNow held right after. A draft whose fingerprint differs
// is unsaved; a ServiceNow value that differs from the remembered one means someone else edited the change, and the
// save stops to ask — the same check a modify makes before its save (modifyDiff.detectRemoteConflicts).

import { buildEnvironmentChangePayload, type CtaskTemplate, type EnvironmentKey, type EnvironmentValueByKey } from '../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgDraftState } from './changeDraft.ts';
import type { ChangeWizardSession } from './changeWizardSession.ts';
import { saveCreatedChange, type SaveCreatedChangeInput } from './createdChanges.ts';
import type { CreatedChangeSummary } from './createOutcome.ts';
import { readTaskEnvironmentTicks, type CtaskEnvironmentPlan, type PlanEnvironmentKey } from './ctaskEnvironmentPlan.ts';
import { detectRemoteConflicts, type RemoteConflict } from './modifyDiff.ts';
import { fetchChangeSnapshot } from './modifyLoad.ts';

/** What the job last wrote to one created change, and what ServiceNow held right after. */
export interface SavedChangeBaseline {
  /** The change's own fields as last written. */
  changeSignature: string;
  /** The change's own task cards as last written. */
  taskSignature: string;
  /** The tracked values ServiceNow held after the write, for the someone-else-changed-it check. Absent if unread. */
  snapshot?: Record<string, string>;
}

/** Each created change's baseline, by change number. */
export type SavedBaselines = Record<string, SavedChangeBaseline>;

/** One created change with work not in ServiceNow yet: its fields, its tasks, or both. */
export interface UnsavedChange {
  createdChange: CreatedChangeSummary;
  isChangeUnsaved: boolean;
  areTasksUnsaved: boolean;
}

/** Why a save stopped part way: a value someone else changed, or ServiceNow refused the write. */
export type SyncStop =
  | { kind: 'conflicts'; changeNumber: string; conflicts: RemoteConflict[] }
  | { kind: 'failed'; changeNumber: string; reason: string };

/** What one save did: the changes written, their new baselines, plain notes, and why it stopped, if it did. */
export interface SyncOutcome {
  savedNumbers: string[];
  savedBaselines: SavedBaselines;
  notes: string[];
  stop?: SyncStop;
}

/** What a save needs. */
export interface SyncInput {
  draft: CrgDraftState;
  session: ChangeWizardSession;
  environmentValueByKey: EnvironmentValueByKey;
  ctaskEnvironmentPlan: CtaskEnvironmentPlan;
  /** True only after the user chose "Save mine anyway" over values someone else changed. */
  shouldOverwrite: boolean;
}

/** The ServiceNow reads and writes a save goes through; replaceable in tests. */
export interface ChangeSyncWriters {
  readSnapshot: (changeNumber: string) => Promise<Record<string, string>>;
  saveChange: (saveInput: SaveCreatedChangeInput) => Promise<string>;
}

const DEFAULT_WRITERS: ChangeSyncWriters = { readSnapshot: fetchChangeSnapshot, saveChange: (saveInput) => saveCreatedChange(saveInput) };

/** The fields one environment's change is written with — the save's own payload, so the two cannot disagree. */
function buildChangeSignature(draft: CrgDraftState, environmentLabel: PlanEnvironmentKey): string {
  return JSON.stringify(buildEnvironmentChangePayload(draft, environmentLabel.toLowerCase() as EnvironmentKey));
}

/**
 * The task cards that belong on one change, judged against the environments that have a change (not the ticks of the
 * moment, which a retry switches off for a while).
 */
function buildTaskSignature(draft: CrgDraftState, createdChanges: readonly CreatedChangeSummary[], environmentLabel: PlanEnvironmentKey): string {
  const createdLabels = createdChanges.flatMap((createdChange) => (createdChange.environmentLabel ? [createdChange.environmentLabel] : []));
  const ownCards: CtaskTemplate[] = draft.changeTasks.filter((card) => readTaskEnvironmentTicks(card, createdLabels)[environmentLabel]);
  return JSON.stringify(ownCards);
}

/** The baseline for one created change as the draft holds it now — recorded once the change holds exactly that. */
export function buildSavedBaseline(
  draft: CrgDraftState, createdChanges: readonly CreatedChangeSummary[], createdChange: CreatedChangeSummary, snapshot?: Record<string, string>,
): SavedChangeBaseline {
  const environmentLabel = createdChange.environmentLabel;
  if (!environmentLabel) return { changeSignature: '', taskSignature: '', snapshot };
  return {
    changeSignature: buildChangeSignature(draft, environmentLabel),
    taskSignature: buildTaskSignature(draft, createdChanges, environmentLabel),
    snapshot,
  };
}

/**
 * The created changes whose work is not all in ServiceNow. A job from before baselines were kept has none: it counts
 * as unsaved until its last step saved it, exactly as it did before.
 */
export function listUnsavedChanges(draft: CrgDraftState, session: ChangeWizardSession): UnsavedChange[] {
  return session.createdChanges.flatMap((createdChange) => {
    const baseline = session.savedBaselines?.[createdChange.changeNumber];
    if (!baseline) return session.hasSavedChanges ? [] : [{ createdChange, isChangeUnsaved: true, areTasksUnsaved: true }];
    const current = buildSavedBaseline(draft, session.createdChanges, createdChange);
    const isChangeUnsaved = current.changeSignature !== baseline.changeSignature;
    const areTasksUnsaved = current.taskSignature !== baseline.taskSignature;
    return isChangeUnsaved || areTasksUnsaved ? [{ createdChange, isChangeUnsaved, areTasksUnsaved }] : [];
  });
}

/** The values someone else changed on one change since the job last wrote it, or none (none known when never read). */
async function readOthersEdits(unsaved: UnsavedChange, baseline: SavedChangeBaseline | undefined, writers: ChangeSyncWriters): Promise<RemoteConflict[]> {
  if (!baseline?.snapshot) return [];
  const freshSnapshot = await writers.readSnapshot(unsaved.createdChange.changeNumber);
  return detectRemoteConflicts(baseline.snapshot, freshSnapshot, []);
}

/** Writes one unsaved change (its tasks only when they changed) and returns its new baseline and note. */
async function saveOneChange(unsaved: UnsavedChange, input: SyncInput, writers: ChangeSyncWriters): Promise<{ baseline: SavedChangeBaseline; note: string }> {
  const note = await writers.saveChange({
    draft: input.draft, createdChange: unsaved.createdChange, environmentValueByKey: input.environmentValueByKey,
    ctaskEnvironmentPlan: input.ctaskEnvironmentPlan, shouldSaveTasks: unsaved.areTasksUnsaved,
  });
  let snapshot: Record<string, string> | undefined;
  try {
    snapshot = await writers.readSnapshot(unsaved.createdChange.changeNumber);
  } catch {
    // A failed re-read leaves no snapshot, so the next save simply skips the check rather than failing.
  }
  return { baseline: buildSavedBaseline(input.draft, input.session.createdChanges, unsaved.createdChange, snapshot), note };
}

/**
 * Saves every created change that holds unsaved work, one after another, each written once. It stops at the first
 * change someone else edited in ServiceNow (unless the user chose to overwrite) or that ServiceNow refused; the
 * changes saved before it stay saved and are reported.
 */
export async function saveUnsavedChanges(input: SyncInput, writers: ChangeSyncWriters = DEFAULT_WRITERS): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { savedNumbers: [], savedBaselines: { ...input.session.savedBaselines }, notes: [] };
  for (const unsaved of listUnsavedChanges(input.draft, input.session)) {
    const changeNumber = unsaved.createdChange.changeNumber;
    try {
      const conflicts = input.shouldOverwrite ? [] : await readOthersEdits(unsaved, outcome.savedBaselines[changeNumber], writers);
      if (conflicts.length > 0) return { ...outcome, stop: { kind: 'conflicts', changeNumber, conflicts } };
      const { baseline, note } = await saveOneChange(unsaved, input, writers);
      outcome.savedBaselines[changeNumber] = baseline;
      outcome.savedNumbers.push(changeNumber);
      outcome.notes.push(note);
    } catch (saveError) {
      return { ...outcome, stop: { kind: 'failed', changeNumber, reason: saveError instanceof Error ? saveError.message : String(saveError) } };
    }
  }
  return outcome;
}
