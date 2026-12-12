// wizardJobProps.ts — The one contract every Wizard job screen follows, so Home can open any of them the same way.

/** The jobs offered on Home. */
export type WizardJobId = 'change' | 'prb' | 'review' | 'releases' | 'releaseNotes';

/** What Home hands every job: the way back to Home. */
export interface WizardJobProps {
  onExit: () => void;
}

/** The job ids in Home's order, for code that needs to walk them. */
export const WIZARD_JOB_IDS: readonly WizardJobId[] = ['change', 'prb', 'review', 'releases', 'releaseNotes'];

/**
 * Where the change job opens when Home's own tile was pressed: straight into a new change, the templates screen, or
 * fixing one that is already in ServiceNow. Without it the job shows its own three-way menu.
 */
export type ChangeEntry = 'create' | 'templates' | 'modify';
