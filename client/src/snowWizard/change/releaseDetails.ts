// releaseDetails.ts — The release's details, pasted from its Confluence page, kept inside each Implementation task (pure).
//
// Whoever deploys works from the Implementation task, but the facts they need (repositories, tags, workflow runs) sit on
// the release's Confluence page. The Wizard asks for them once and keeps them as a marked section of every Implementation
// task's description — the same way the backout plan is kept — so creating, saving and checking need no extra field.

import type { CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import { isImplementationTask, type BackoutTask } from './implementationBackout.ts';

/** One task's new description. */
export interface ReleaseDetailsUpdate {
  taskId: string;
  description: string;
}

const SECTION_START = '--- Release details (from Confluence) ---';
const SECTION_END = '--- End release details ---';
// Only the line breaks the section itself adds are left out, so the text comes back exactly as the user typed it.
const SECTION_PATTERN = /\n*--- Release details \(from Confluence\) ---\n?([\s\S]*?)\n?--- End release details ---/;

/** The release details kept in a task's description, exactly as pasted, or '' when there are none. */
export function readReleaseDetails(description: string): string {
  return SECTION_PATTERN.exec(description)?.[1] ?? '';
}

/** The description without its release details: they belong to one release, so a saved task must never carry them on. */
export function removeReleaseDetails(description: string): string {
  return SECTION_PATTERN.test(description) ? description.replace(SECTION_PATTERN, '').trim() : description;
}

/** The description with its release details set to this text, replacing an earlier paste; empty text takes them out. */
export function upsertReleaseDetails(description: string, releaseDetails: string): string {
  const otherText = removeReleaseDetails(description);
  if (releaseDetails.trim() === '') return otherText;
  const detailsSection = `${SECTION_START}\n${releaseDetails}\n${SECTION_END}`;
  return otherText === '' ? detailsSection : `${otherText}\n\n${detailsSection}`;
}

/** The change's Implementation tasks: the ones that carry the release details. */
export function listImplementationTasks(tasks: readonly CtaskTemplate[]): CtaskTemplate[] {
  return tasks.filter(isImplementationTask);
}

/** The details this change already has: the first Implementation task's that holds any. */
export function readChangeReleaseDetails(tasks: readonly BackoutTask[]): string {
  return tasks.filter(isImplementationTask).map((task) => readReleaseDetails(task.description)).find((details) => details !== '') ?? '';
}

/**
 * The updates that give an Implementation task added after the paste the same details, so the user is never asked twice.
 * A task already in ServiceNow is left alone: it changes only when the user edits the box.
 */
export function listMissingReleaseDetailsUpdates(tasks: readonly BackoutTask[], existingTaskIds: ReadonlySet<string>): ReleaseDetailsUpdate[] {
  const releaseDetails = readChangeReleaseDetails(tasks);
  if (releaseDetails === '') return [];
  return tasks
    .filter((task) => isImplementationTask(task) && !existingTaskIds.has(task.id) && readReleaseDetails(task.description) === '')
    .map((task) => ({ taskId: task.id, description: upsertReleaseDetails(task.description, releaseDetails) }));
}
