// ReleaseDetailsCard.tsx — Asks once for the release's details from its Confluence page and puts them on the Implementation task.
//
// Shown on "Build the tasks" and, for a change started from a template (which passes that screen by), on "Check your
// picks". It never holds Next: a change whose release has no page can go on without it.

import { useId } from 'react';

import type { CrgHook } from '../changeDraft.ts';
import styles from '../ChangeWizard.module.css';
import { listImplementationTasks, readChangeReleaseDetails, upsertReleaseDetails } from '../releaseDetails.ts';
import { describeTaskCard } from '../taskCards.ts';
import { buildTaskTemplateData } from '../templateSave.ts';

const DETAILS_HINT = 'Open the Confluence page for this release, copy its deployment steps and paste them here. Whoever deploys will see them on the task.';

/** The paste box, or nothing while the change has no Implementation task to put the details on. */
export default function ReleaseDetailsCard({ crg }: { crg: CrgHook }) {
  const headingId = useId();
  const { changeTasks } = crg.state;
  const implementationTasks = listImplementationTasks(changeTasks);
  if (implementationTasks.length === 0) return null;
  const releaseDetails = readChangeReleaseDetails(changeTasks);
  const taskNames = implementationTasks.map((task) => describeTaskCard(task, changeTasks.indexOf(task))).join(', ');
  const saveDetails = (pastedText: string) => {
    for (const task of implementationTasks) {
      crg.actions.updateChangeTask(task.id, { ...buildTaskTemplateData(task), description: upsertReleaseDetails(task.description, pastedText) });
    }
  };
  return (
    <section className={styles.card} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.cardTitle}>Paste the release details from Confluence</h3>
      <p className={styles.hint}>{DETAILS_HINT}</p>
      <textarea className={styles.textArea} aria-labelledby={headingId} value={releaseDetails} placeholder="Paste the deployment steps here"
        onChange={(changeEvent) => saveDetails(changeEvent.target.value)} />
      {releaseDetails === ''
        ? <p className={styles.noticeText}>{`Not pasted yet. They go on: ${taskNames}.`}</p>
        : <p className={styles.successText} role="status">{`✓ Added to: ${taskNames}.`}</p>}
    </section>
  );
}
