// newChangePrefill.ts — Fills the people and group a new change usually needs (you, and last time's team) and remembers the group.
//
// Owner and Requested by default to the signed-in ServiceNow user, and Assignment group to the one used on the last
// change, so a person raising a similar change each week does not search for the same names again. A value a template
// or the user already set is never touched. The remembered group lives in browser storage like the other Wizard settings.

import { useEffect, useRef } from 'react';

import type { ChgBasicInfo, SnowReference } from '../../views/SnowHub/hooks/useCrgState.ts';
import { useWizardConnectionStore } from '../shell/wizardConnectionStore.ts';
import type { CrgHook } from './changeDraft.ts';

/** Browser-storage key holding the last Assignment group used on a change. */
export const LAST_ASSIGNMENT_GROUP_STORAGE_KEY = 'snowWizard:lastAssignmentGroup';

/** True when a reference holds a real ServiceNow record (a list line was picked). */
function isPickedReference(reference: SnowReference | null | undefined): reference is SnowReference {
  return Boolean(reference && reference.sysId && reference.displayName);
}

/** The Assignment group remembered from the last change, or null when none is saved or the saved value is unreadable. */
export function readRememberedAssignmentGroup(): SnowReference | null {
  try {
    const storedText = window.localStorage.getItem(LAST_ASSIGNMENT_GROUP_STORAGE_KEY);
    const storedReference = storedText ? JSON.parse(storedText) as Partial<SnowReference> : null;
    return isPickedReference(storedReference as SnowReference | null)
      ? { sysId: String(storedReference?.sysId), displayName: String(storedReference?.displayName) } : null;
  } catch {
    return null;
  }
}

/** Remembers a picked Assignment group for the next new change. An unpicked value is ignored. */
export function rememberAssignmentGroup(assignmentGroup: SnowReference): void {
  if (!isPickedReference(assignmentGroup)) return;
  try {
    window.localStorage.setItem(LAST_ASSIGNMENT_GROUP_STORAGE_KEY, JSON.stringify(assignmentGroup));
  } catch {
    // Storage full or blocked: the next change just starts without the shortcut.
  }
}

/** What to fill in: only the boxes that are empty now, from the signed-in user and the remembered group. */
export function buildPrefillPatch(
  basicInfo: Pick<ChgBasicInfo, 'assignedTo' | 'requestedBy' | 'assignmentGroup'>,
  signedInUser: SnowReference | null,
  rememberedGroup: SnowReference | null,
): Partial<Pick<ChgBasicInfo, 'assignedTo' | 'requestedBy' | 'assignmentGroup'>> {
  const patch: Partial<Pick<ChgBasicInfo, 'assignedTo' | 'requestedBy' | 'assignmentGroup'>> = {};
  const isBoxEmpty = (reference: SnowReference): boolean => reference.sysId === '' && reference.displayName.trim() === '';
  if (signedInUser && isBoxEmpty(basicInfo.assignedTo)) patch.assignedTo = signedInUser;
  if (signedInUser && isBoxEmpty(basicInfo.requestedBy)) patch.requestedBy = signedInUser;
  if (rememberedGroup && isBoxEmpty(basicInfo.assignmentGroup)) patch.assignmentGroup = rememberedGroup;
  return patch;
}

/**
 * Once per visit to "Tell us about the change" on a new change, fills the empty Owner, Requested by and Assignment
 * group. Once only, so a person who clears a box on purpose is not overruled while they work.
 */
export function useNewChangePrefill(crg: CrgHook, isNewChange: boolean): void {
  const hasRunRef = useRef(false);
  const snowConnection = useWizardConnectionStore((connectionStore) => connectionStore.snow);
  const { setChgBasicInfo } = crg.actions;
  const basicInfo = crg.state.chgBasicInfo;

  useEffect(() => {
    if (!isNewChange || hasRunRef.current) return;
    // The Wizard only opens a job once ServiceNow answered, but wait for it rather than miss the name.
    if (snowConnection.status !== 'connected') return;
    const { identitySysId = '', identity } = snowConnection;
    const signedInUser = identitySysId !== '' && identity !== '' ? { sysId: identitySysId, displayName: identity } : null;
    const remembered = readRememberedAssignmentGroup();
    hasRunRef.current = true;
    const patch = buildPrefillPatch(basicInfo, signedInUser, remembered);
    if (Object.keys(patch).length > 0) setChgBasicInfo(patch);
  }, [isNewChange, snowConnection, basicInfo, setChgBasicInfo]);
}
