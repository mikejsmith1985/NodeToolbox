// useReleaseDetails.ts — Gives an Implementation task added after the release details were pasted the same details.
//
// Runs the pure rule (releaseDetails.ts) whenever the tasks change, so the one box is enough however late a task is added.

import { useEffect } from 'react';

import type { CrgHook } from './changeDraft.ts';
import type { ChangeWizardSession } from './changeWizardSession.ts';
import { listMissingReleaseDetailsUpdates } from './releaseDetails.ts';
import { buildTaskTemplateData } from './templateSave.ts';

/** Copies the pasted release details into new Implementation tasks that have none. */
export function useReleaseDetails(crg: CrgHook, session: ChangeWizardSession): void {
  const { changeTasks } = crg.state;
  const { updateChangeTask } = crg.actions;
  const existingTasks = session.modify?.existingTasks;

  useEffect(() => {
    const existingTaskIds = new Set((existingTasks ?? []).map((link) => link.taskId));
    for (const update of listMissingReleaseDetailsUpdates(changeTasks, existingTaskIds)) {
      const task = changeTasks.find((changeTask) => changeTask.id === update.taskId);
      if (task) updateChangeTask(update.taskId, { ...buildTaskTemplateData(task), description: update.description });
    }
  }, [changeTasks, existingTasks, updateChangeTask]);
}
