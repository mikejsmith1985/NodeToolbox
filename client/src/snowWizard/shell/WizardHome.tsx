// WizardHome.tsx — The Wizard's home: large choices in two groups (ServiceNow changes, Jira and reports), held closed until ServiceNow and Jira are
// connected, then each opens its own guided job.

import { useUnsavedCreatedChangeNumbers } from '../change/changeWizardSession.ts';
import { describeAge } from './describeAge.ts';
import type { ChangeEntry, WizardJobId } from './wizardJobProps.ts';
import { useWizardJobStore, type WizardJobKind } from './wizardJobStore.ts';
import styles from './WizardShell.module.css';

interface WizardJobChoice {
  jobId: WizardJobId;
  /** Set on the change job's three tiles: which screen of the job to open straight into. */
  changeEntry?: ChangeEntry;
  title: string;
  description: string;
}

interface WizardJobSection {
  heading: string;
  choices: readonly WizardJobChoice[];
}

/** The jobs, in the words the user would use for them, grouped by where the work happens. */
const WIZARD_JOB_SECTIONS: readonly WizardJobSection[] = [
  {
    heading: 'ServiceNow changes',
    choices: [
      { jobId: 'change', changeEntry: 'create', title: 'Create a new change', description: 'Raise a change for a release, one per environment, step by step.' },
      { jobId: 'change', changeEntry: 'templates', title: 'Start from a template', description: 'Pick a saved template and start a new change with its choices already filled in.' },
      { jobId: 'change', changeEntry: 'modify', title: 'Fix a change in ServiceNow', description: 'Load a change by its number, fix what needs fixing, and save it.' },
      { jobId: 'review', title: 'Review a change', description: 'Check any change against the review rules and get a plain-English note for its author.' },
    ],
  },
  {
    heading: 'Jira and reports',
    choices: [
      { jobId: 'prb', title: 'Turn a problem into Jira work', description: 'Find a problem record and create its Defect and two Stories together.' },
      { jobId: 'releaseNotes', title: 'Write release notes', description: 'Turn an upcoming Jira release into release notes, grouped by Feature, ready to email.' },
      { jobId: 'releases', title: 'Write up my releases', description: 'Gather the releases that match your search, over any period, into a report you can share.' },
    ],
  },
];

/** Which saved change job each entry would pick up, so its tile can say so. */
const RESUMABLE_JOB_KIND_BY_ENTRY: Partial<Record<ChangeEntry, WizardJobKind>> = { create: 'newChange', modify: 'modifyChange' };

const NOT_READY_REASON = 'Connect ServiceNow and Jira first';

interface WizardHomeProps {
  isReady: boolean;
  onOpenSettings: () => void;
  onChooseJob: (jobId: WizardJobId, changeEntry?: ChangeEntry) => void;
}

/** One big tile; a change tile whose job is already under way says when it picks up from. */
function JobTile({ jobChoice, isReady, onChooseJob }: { jobChoice: WizardJobChoice; isReady: boolean; onChooseJob: WizardHomeProps['onChooseJob'] }) {
  const waitingKind = jobChoice.changeEntry ? RESUMABLE_JOB_KIND_BY_ENTRY[jobChoice.changeEntry] : undefined;
  const waitingJob = useWizardJobStore((state) => (waitingKind ? state.jobs[waitingKind] : undefined));
  const isWaiting = waitingJob?.status === 'inProgress';
  return (
    <button type="button" className={styles.choiceCard} disabled={!isReady} onClick={() => onChooseJob(jobChoice.jobId, jobChoice.changeEntry)}>
      <span className={styles.choiceTitle}>{jobChoice.title}</span>
      <span className={styles.choiceDescription}>{jobChoice.description}</span>
      {isWaiting && waitingJob ? <span className={styles.hint}>{`Picks up the one you started ${describeAge(waitingJob.updatedAt)}.`}</span> : null}
      {!isReady && <span className={styles.hint}>{NOT_READY_REASON}</span>}
    </button>
  );
}

/** The home screen. */
export default function WizardHome({ isReady, onOpenSettings, onChooseJob }: WizardHomeProps) {
  const unsavedChangeNumbers = useUnsavedCreatedChangeNumbers();
  return (
    <section aria-labelledby="home-heading">
      {unsavedChangeNumbers.length > 0 ? (
        <div className={styles.card} role="note">
          <p className={styles.connectionLine}>{`⚠ ${unsavedChangeNumbers.join(' and ')} ${unsavedChangeNumbers.length === 1 ? 'is' : 'are'} in ServiceNow but not finished yet.`}</p>
          <div className={styles.actions}>
            <button type="button" className={styles.primaryButton} disabled={!isReady} onClick={() => onChooseJob('change', 'create')}>Finish {unsavedChangeNumbers.length === 1 ? 'it' : 'them'}</button>
          </div>
        </div>
      ) : null}
      <h2 id="home-heading" className={styles.cardTitle}>What would you like to do?</h2>
      {WIZARD_JOB_SECTIONS.map((section) => (
        <section key={section.heading} aria-label={section.heading}>
          <h3 className={styles.sectionHeading}>{section.heading}</h3>
          <div className={styles.choiceGrid}>
            {section.choices.map((jobChoice) => (
              <JobTile key={jobChoice.title} jobChoice={jobChoice} isReady={isReady} onChooseJob={onChooseJob} />
            ))}
          </div>
        </section>
      ))}
      <p className={styles.hint}>
        Tip: keep this page and its ServiceNow and Jira tabs open while you work — closing a tab means pressing Connect
        again for it.
      </p>
      <button type="button" className={styles.secondaryButton} onClick={onOpenSettings}>Settings</button>
    </section>
  );
}
