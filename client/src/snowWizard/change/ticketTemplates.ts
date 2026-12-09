// ticketTemplates.ts — Turns an existing CHG into a template draft, names templates made from tickets, and checks library room (pure).
//
// "Save as template" on a found ticket must save it exactly as it stands, in one click, without the person typing a
// name; "Edit before saving" opens the same values in the editor. Both start from the draft built here, so the two
// paths can never disagree about what a ticket holds.

import { applyChgSnapshot, buildEmptyCrgDraft, type ChgSnapshot, type CtaskTemplate, type CtaskTemplateData } from '../../views/SnowHub/hooks/useCrgState.ts';
import { MAX_TEMPLATES } from '../../views/SnowHub/hooks/useCrgTemplates.ts';
import { MAX_CTASK_TEMPLATES } from '../../views/SnowHub/hooks/useCtaskTemplates.ts';
import type { CrgDraftState } from './changeDraft.ts';
import type { SnowTicketSummary } from './ticketSearch.ts';

/** What a template editor session starts from: nothing, a saved template, or a CHG found in ServiceNow. */
export type TemplateEditorSession =
  | { kind: 'new' }
  | { kind: 'existing'; templateId: string }
  | { kind: 'ticket'; chgSnapshot: ChgSnapshot; suggestedName: string };

/** The saved task (CTASK template) being edited: which one (null for a new one), its name and its values. */
export interface TaskTemplateEditorSession {
  templateId: string | null;
  name: string;
  taskData: CtaskTemplateData;
}

const EMPTY_REFERENCE = { sysId: '', displayName: '' };

/** A blank saved task. */
export function buildBlankTaskTemplateSession(): TaskTemplateEditorSession {
  return {
    templateId: null,
    name: '',
    taskData: {
      shortDescription: '', description: '', assignmentGroup: { ...EMPTY_REFERENCE }, assignedTo: { ...EMPTY_REFERENCE },
      plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: '',
    },
  };
}

/** A saved task opened for editing. */
export function buildTaskTemplateSession(ctaskTemplate: CtaskTemplate): TaskTemplateEditorSession {
  const { id: templateId, name, createdAt: _createdAt, sourceTemplateId: _sourceTemplateId, ...taskData } = ctaskTemplate;
  return { templateId, name, taskData };
}

/** A CTASK read from ServiceNow, ready to save as a saved task: its values without the dates of the change it was on. */
export function buildTaskDataFromTicket(ticketTaskData: CtaskTemplateData): CtaskTemplateData {
  return { ...ticketTaskData, plannedStartDate: '', plannedEndDate: '' };
}

/** The draft a template is saved from when it is built straight from a CHG: every reusable field and its tasks. */
export function buildTemplateDraftFromChgSnapshot(chgSnapshot: ChgSnapshot): CrgDraftState {
  return applyChgSnapshot(buildEmptyCrgDraft(), chgSnapshot);
}

/** Whether a name is already taken, ignoring case and outer spaces. */
function isNameTaken(candidateName: string, existingNames: readonly string[]): boolean {
  const wantedName = candidateName.trim().toLowerCase();
  return existingNames.some((existingName) => existingName.trim().toLowerCase() === wantedName);
}

/**
 * A name for a template made from a ticket: its short description, or its number when it has none. A clash adds the
 * number, then a counter, so saving the same ticket twice never overwrites or confuses the first template.
 */
export function buildTicketTemplateName(ticket: Pick<SnowTicketSummary, 'number' | 'shortDescription'>, existingNames: readonly string[]): string {
  const baseName = ticket.shortDescription.trim() || ticket.number;
  if (!isNameTaken(baseName, existingNames)) return baseName;
  const numberedName = baseName === ticket.number ? baseName : `${baseName} (${ticket.number})`;
  if (!isNameTaken(numberedName, existingNames)) return numberedName;
  let copyNumber = 2;
  while (isNameTaken(`${numberedName} ${copyNumber}`, existingNames)) copyNumber += 1;
  return `${numberedName} ${copyNumber}`;
}

/**
 * Why a new change template (and the task templates for its tasks) would not fit, or null when it does. The stores
 * drop their oldest entry when full, so the library checks first rather than silently losing someone's template.
 */
export function describeNoRoomForChgTemplate(changeTemplateCount: number, taskTemplateCount: number, newTaskCount: number): string | null {
  if (changeTemplateCount >= MAX_TEMPLATES) {
    return `The library already holds ${MAX_TEMPLATES} CHG templates, the most it keeps. Delete one first.`;
  }
  if (taskTemplateCount + newTaskCount > MAX_CTASK_TEMPLATES) {
    return `This change has ${newTaskCount} CTASKs, and the library has room for ${Math.max(MAX_CTASK_TEMPLATES - taskTemplateCount, 0)} more CTASK templates. Delete some first.`;
  }
  return null;
}

/** Why a new CTASK template would not fit, or null when it does. */
export function describeNoRoomForCtaskTemplate(taskTemplateCount: number): string | null {
  return taskTemplateCount >= MAX_CTASK_TEMPLATES
    ? `The library already holds ${MAX_CTASK_TEMPLATES} CTASK templates, the most it keeps. Delete one first.`
    : null;
}
