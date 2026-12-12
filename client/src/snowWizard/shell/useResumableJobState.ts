// useResumableJobState.ts — Keeps one Wizard job's state in the browser as it changes, so leaving the job part-way (or
// closing the window) never loses the work: reopening it picks up where it was left. Follows the change job's pattern:
// wizardJobStore holds the job and where its entries are kept; the entries themselves go under the job's payloadKey.

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { describeAge } from './describeAge.ts';
import { useWizardJobStore, type WizardJobKind } from './wizardJobStore.ts';

/** How to keep one kind of job. */
export interface ResumableJobOptions<State> {
  kind: WizardJobKind;
  /** The step a brand-new job starts on, recorded in the job store. */
  firstStepId: string;
  createInitialState: () => State;
  /** Makes a saved state safe to show again (for example, a read that was still running when the page closed). */
  repairSavedState?: (savedState: State) => State;
  /** Turns the text read from storage into state (default: plain JSON); lets a job restore dates. */
  parseSavedState?: (savedText: string) => State;
  /** The step the state is on, so the job store can say where the job was left. */
  readStepId?: (state: State) => string;
}

/** What the job screen needs besides its state. */
export interface ResumableJob<State> {
  state: State;
  setState: Dispatch<SetStateAction<State>>;
  /** "5 minutes ago" when this open picked up a saved job; null for a fresh one. */
  resumedAgeText: string | null;
  /** Throws the saved work away and begins again. */
  startOver: () => void;
  /** Forgets the saved work because the job is complete. */
  finishJob: () => void;
}

function readSavedText(payloadKey: string): string | null {
  try {
    return localStorage.getItem(payloadKey);
  } catch {
    return null;
  }
}

function writeSavedText(payloadKey: string, savedText: string): void {
  try {
    localStorage.setItem(payloadKey, savedText);
  } catch {
    // Storage can be blocked or full; the job still works, it just cannot be picked up later.
  }
}

function removeSavedText(payloadKey: string): void {
  try {
    localStorage.removeItem(payloadKey);
  } catch {
    // Nothing to forget.
  }
}

/** The saved state of an in-progress job of this kind, or null when there is none or it cannot be read. */
function loadSavedState<State>(options: ResumableJobOptions<State>): { state: State; ageText: string } | null {
  const savedJob = useWizardJobStore.getState().jobs[options.kind];
  if (!savedJob || savedJob.status !== 'inProgress') return null;
  const savedText = readSavedText(savedJob.payloadKey);
  if (savedText === null) return null;
  try {
    const parsedState = options.parseSavedState ? options.parseSavedState(savedText) : (JSON.parse(savedText) as State);
    return { state: options.repairSavedState ? options.repairSavedState(parsedState) : parsedState, ageText: describeAge(savedJob.updatedAt) };
  } catch {
    return null; // A damaged save is treated as no save: the job starts fresh.
  }
}

/** The job's state, saved on every change, and the way to start over or finish. */
export function useResumableJobState<State>(options: ResumableJobOptions<State>): ResumableJob<State> {
  const [initial] = useState(() => {
    const saved = loadSavedState(options);
    return { state: saved?.state ?? options.createInitialState(), ageText: saved?.ageText ?? null };
  });
  const [state, setState] = useState<State>(initial.state);
  const [resumedAgeText, setResumedAgeText] = useState<string | null>(initial.ageText);
  const isSavingAllowed = useRef(true);
  const untouchedState = useRef<State | null>(initial.ageText === null ? initial.state : null);
  const { kind, firstStepId, readStepId } = options;

  // An untouched fresh job is not saved, so merely opening a job never leaves a "picked up" notice behind.
  useEffect(() => {
    if (!isSavingAllowed.current || state === untouchedState.current) return;
    const jobStore = useWizardJobStore.getState();
    const { job } = jobStore.startJob(kind, firstStepId, Date.now());
    writeSavedText(job.payloadKey, JSON.stringify(state));
    jobStore.recordStep(kind, readStepId ? readStepId(state) : firstStepId, Date.now());
  }, [state, kind, firstStepId, readStepId]);

  const forgetSavedJob = useCallback(() => {
    const savedJob = useWizardJobStore.getState().jobs[kind];
    if (savedJob) removeSavedText(savedJob.payloadKey);
    useWizardJobStore.getState().discardJob(kind);
  }, [kind]);

  const startOver = useCallback(() => {
    forgetSavedJob();
    const freshState = options.createInitialState();
    untouchedState.current = freshState;
    setState(freshState);
    setResumedAgeText(null);
    // `options.createInitialState` is stable per job screen; reading it here avoids re-creating this callback.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forgetSavedJob]);

  const finishJob = useCallback(() => {
    isSavingAllowed.current = false;
    forgetSavedJob();
  }, [forgetSavedJob]);

  return { state, setState, resumedAgeText, startOver, finishJob };
}
