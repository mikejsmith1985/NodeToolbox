// useCreatedChangeSaver.ts — Saves each fix to a new change's created CHGs as soon as it is made, and says how it went.
//
// Owner decision (Dec 12): "writing each fix to ServiceNow as soon as it is applied is OK", so a new change has one
// finish line — once its changes exist, nothing waits for a final Save. A fix asks for a save; the save runs once the
// draft has settled (a fix can set off follow-on edits, such as the change's backout plan copied into its
// Implementation tasks), writes only the changes that differ from what was last written (createdChangeSync.ts), and
// reports per fix: saving, saved to which changes, not saved and why, or someone else changed it first. Saves never
// overlap, so nothing is written twice. A modify keeps its single explicit "Save the change" and never uses this.

import { useEffect, useMemo, useRef, useState } from 'react';

import type { EnvironmentValueByKey } from '../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgHook } from './changeDraft.ts';
import type { ChangeWizardSession } from './changeWizardSession.ts';
import { listUnsavedChanges, saveUnsavedChanges, type ChangeSyncWriters, type SyncOutcome } from './createdChangeSync.ts';
import type { CtaskEnvironmentPlan } from './ctaskEnvironmentPlan.ts';
import type { RemoteConflict } from './modifyDiff.ts';

/** The places a fix is made, each with its own status line. */
export type FixSaveId = 'riskCheck' | 'writing' | 'stepEdits' | 'leftover';

/** How the last save of one fix went. */
export type FixSaveStatus =
  | { kind: 'saving' }
  | { kind: 'saved'; changeNumbers: string[] }
  | { kind: 'failed'; reason: string }
  | { kind: 'conflicts'; changeNumber: string; conflicts: RemoteConflict[] };

/** What the job's screens use to save fixes and show how each went. */
export interface CreatedChangeSaver {
  /** True for a new change whose changes exist in ServiceNow — the only time fixes are saved at once. */
  isActive: boolean;
  /** The created changes holding work not in ServiceNow yet. */
  unsavedChangeNumbers: string[];
  statusByFix: Partial<Record<FixSaveId, FixSaveStatus>>;
  /** Saves what a fix changed, once the draft settles. Safe to call often: only differences are written. */
  requestSave: (fixId: FixSaveId) => void;
  /** After a conflict: writes the user's values over the ones someone else changed. */
  saveMineAnyway: (fixId: FixSaveId) => void;
  /** After a conflict: writes nothing, leaving the change as the other person left it. */
  keepTheirs: (fixId: FixSaveId) => void;
}

/** What the saver needs from the job. */
export interface CreatedChangeSaverInput {
  crg: CrgHook;
  session: ChangeWizardSession;
  updateSession: (update: Partial<ChangeWizardSession>) => void;
  environmentValueByKey: EnvironmentValueByKey;
  ctaskEnvironmentPlan: CtaskEnvironmentPlan;
  /** Replaceable in tests; absent ⇒ ServiceNow. */
  writers?: ChangeSyncWriters;
}

// How long the draft must stay still before a requested save runs, so one fix and its follow-on edits go in one write.
const SAVE_SETTLE_DELAY_MS = 250;
const KEPT_THEIRS_REASON = 'you chose to keep the values someone else saved in ServiceNow. Your edits stay here; save them from the last step if you change your mind.';

/** A plain "CHG1 saved." note says nothing the status line does not; any other note (an assignment warning) is kept. */
function listWorthKeepingNotes(outcome: SyncOutcome): string[] {
  return outcome.notes.filter((note) => !outcome.savedNumbers.some((changeNumber) => note === `${changeNumber} saved.`));
}

/** The status every fix in one save gets from its outcome. */
function readOutcomeStatus(outcome: SyncOutcome, allChangeNumbers: readonly string[]): FixSaveStatus {
  if (outcome.stop?.kind === 'conflicts') return { kind: 'conflicts', changeNumber: outcome.stop.changeNumber, conflicts: outcome.stop.conflicts };
  if (outcome.stop?.kind === 'failed') {
    const savedPart = outcome.savedNumbers.length > 0 ? `saved to ${outcome.savedNumbers.join(' and ')}, but ` : '';
    return { kind: 'failed', reason: `${savedPart}${outcome.stop.changeNumber} refused it (${outcome.stop.reason})` };
  }
  // Nothing differed: ServiceNow already holds it all, which is what the user needs to hear.
  return { kind: 'saved', changeNumbers: outcome.savedNumbers.length > 0 ? outcome.savedNumbers : [...allChangeNumbers] };
}

/** Keeps the job's list of unsaved changes in the session, so Home warns only when something truly is unsaved. */
function useRecordUnsavedNumbers(isActive: boolean, unsavedChangeNumbers: string[], session: ChangeWizardSession, updateSession: CreatedChangeSaverInput['updateSession']) {
  const unsavedText = unsavedChangeNumbers.join(',');
  const recordedText = session.unsavedChangeNumbers?.join(',');
  useEffect(() => {
    if (!isActive || unsavedText === recordedText) return;
    updateSession({ unsavedChangeNumbers: unsavedText === '' ? [] : unsavedText.split(',') });
  }, [isActive, unsavedText, recordedText, updateSession]);
}

/** The saver for one new-change job. */
export function useCreatedChangeSaver(input: CreatedChangeSaverInput): CreatedChangeSaver {
  const { crg, session, updateSession } = input;
  const [statusByFix, setStatusByFix] = useState<Partial<Record<FixSaveId, FixSaveStatus>>>({});
  const [requestCount, setRequestCount] = useState(0);
  const latestInputRef = useRef(input);
  const pendingFixIdsRef = useRef(new Set<FixSaveId>());
  const shouldOverwriteRef = useRef(false);
  const isSavingRef = useRef(false);
  useEffect(() => { latestInputRef.current = input; });

  const isActive = session.mode === 'create' && session.createdChanges.length > 0;
  const unsavedChangeNumbers = useMemo(
    () => (isActive ? listUnsavedChanges(crg.state, session).map((unsaved) => unsaved.createdChange.changeNumber) : []),
    [isActive, crg.state, session],
  );
  useRecordUnsavedNumbers(isActive, unsavedChangeNumbers, session, updateSession);

  /** Runs one save for every fix waiting, from the draft as it stands now; asks again if more fixes came in meanwhile. */
  async function runPendingSave() {
    if (isSavingRef.current || pendingFixIdsRef.current.size === 0) return;
    isSavingRef.current = true;
    const fixIds = [...pendingFixIdsRef.current];
    pendingFixIdsRef.current.clear();
    const shouldOverwrite = shouldOverwriteRef.current;
    shouldOverwriteRef.current = false;
    const latest = latestInputRef.current;
    const outcome = await saveUnsavedChanges({
      draft: latest.crg.state, session: latest.session, environmentValueByKey: latest.environmentValueByKey,
      ctaskEnvironmentPlan: latest.ctaskEnvironmentPlan, shouldOverwrite,
    }, latest.writers);
    const keptNotes = listWorthKeepingNotes(outcome);
    latestInputRef.current.updateSession({
      savedBaselines: outcome.savedBaselines,
      ...(keptNotes.length > 0 ? { outcomeNotes: [...latestInputRef.current.session.outcomeNotes, ...keptNotes] } : {}),
    });
    const status = readOutcomeStatus(outcome, latest.session.createdChanges.map((createdChange) => createdChange.changeNumber));
    setStatusByFix((current) => ({ ...current, ...Object.fromEntries(fixIds.map((fixId) => [fixId, status])) }));
    isSavingRef.current = false;
    if (pendingFixIdsRef.current.size > 0) setRequestCount((count) => count + 1);
  }

  // Each draft change restarts the wait, so the save runs once the fix and its follow-on edits have all landed.
  // runPendingSave reads only refs, so it need not restart the wait.
  useEffect(() => {
    if (pendingFixIdsRef.current.size === 0) return undefined;
    const saveTimer = setTimeout(() => { void runPendingSave(); }, SAVE_SETTLE_DELAY_MS);
    return () => clearTimeout(saveTimer);
  }, [requestCount, crg.state]);

  function requestSave(fixId: FixSaveId) {
    if (!isActive) return;
    pendingFixIdsRef.current.add(fixId);
    setStatusByFix((current) => ({ ...current, [fixId]: { kind: 'saving' } }));
    setRequestCount((count) => count + 1);
  }

  return {
    isActive,
    unsavedChangeNumbers,
    statusByFix,
    requestSave,
    saveMineAnyway: (fixId) => { shouldOverwriteRef.current = true; requestSave(fixId); },
    keepTheirs: (fixId) => setStatusByFix((current) => ({ ...current, [fixId]: { kind: 'failed', reason: KEPT_THEIRS_REASON } })),
  };
}
