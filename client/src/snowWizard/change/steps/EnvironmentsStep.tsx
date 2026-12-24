// EnvironmentsStep.tsx — Step 4 "Where and when?": which environments get a change, and each one's planned window.
//
// One change is raised per environment ticked. The ServiceNow environment value is picked automatically from
// ServiceNow's own list (or chosen under "More options"); it is never typed.

import { SnowLookupField } from '../../../views/SnowHub/components/SnowLookupField.tsx';
import type { SnowChoiceOptionMap } from '../../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import ChoiceSelect from '../ChoiceSelect.tsx';
import DateTimeField from '../DateTimeField.tsx';
import { DRAFT_ENVIRONMENTS, buildEnvironmentValueByKey, readProductionEnvironmentKey } from '../changeDraft.ts';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import ProductionWindowNotice from './ProductionWindowNotice.tsx';

/** Environments also needs ServiceNow's environment list, read once for the whole job. */
export interface EnvironmentsStepProps extends ChangeStepProps {
  choiceOptions: SnowChoiceOptionMap;
}

type DraftEnvironmentEntry = (typeof DRAFT_ENVIRONMENTS)[number];

const ENVIRONMENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  REL: 'REL — the release (pre-production) environment',
  PRD: 'PRD — Production',
  PFIX: 'PFIX — the Production fix environment',
};
const MODIFY_ENVIRONMENT_NOTE = 'A change belongs to one environment. Keep only the one this change is for.';

/** One environment's start, end and configuration item — the values set for every change, so never folded away. */
function EnvironmentFields({ crg, entry }: Pick<ChangeStepProps, 'crg'> & { entry: DraftEnvironmentEntry }) {
  const environment = crg.state[entry.stateKey];
  return (
    <>
      <div className={styles.fieldRow}>
        <DateTimeField label={`${entry.label} starts`} value={environment.plannedStartDate} onChange={(value) => crg.actions.updateEnvironment(entry.key, { plannedStartDate: value })} />
        <DateTimeField label={`${entry.label} ends`} value={environment.plannedEndDate} onChange={(value) => crg.actions.updateEnvironment(entry.key, { plannedEndDate: value })} />
      </div>
      <p className={styles.hint}>Starts is when the work begins. Ends is when it must be finished: leave room to check it and undo it.</p>
      {entry.key === readProductionEnvironmentKey(crg.state) ? (
        <ProductionWindowNotice draft={crg.state} onUseWindow={(allowedWindow) => crg.actions.updateEnvironment(entry.key, allowedWindow)} />
      ) : null}
      {/* Empty is safe: creating the change uses the change's own system when an environment has none (useCrgState). */}
      <SnowLookupField
        label={`System for ${entry.label} (leave empty to use the one from Tell us about the change)`} placeholder="Search for a system…"
        hint="The system in that environment. REL and PRD often have different ones." shouldWarnWhenUnpicked tableName="cmdb_ci" value={environment.configItem} onChange={(reference) => crg.actions.updateEnvironment(entry.key, { configItem: reference })}
      />
    </>
  );
}

/** The label ServiceNow shows for one of its environment values. */
function readChoiceLabel(environmentChoices: EnvironmentsStepProps['choiceOptions'][string], choiceValue: string | undefined): string {
  return environmentChoices.find((environmentChoice) => environmentChoice.value === choiceValue)?.label ?? 'none found';
}

/** Per-environment override, folded away: the exact ServiceNow environment (picked automatically otherwise). */
function EnvironmentOverrides({ crg, choiceOptions }: EnvironmentsStepProps) {
  const environmentChoices = choiceOptions.u_environment ?? [];
  const automaticValues = buildEnvironmentValueByKey(environmentChoices);
  const enabledEntries = DRAFT_ENVIRONMENTS.filter(({ stateKey }) => crg.state[stateKey].isEnabled);
  return (
    <details className={styles.moreOptions}>
      <summary>More options</summary>
      {enabledEntries.map((entry) => (
        <div key={entry.key} className={styles.card}>
          <ChoiceSelect
            label={`${entry.label}: ServiceNow environment (automatic: ${readChoiceLabel(environmentChoices, automaticValues[entry.key])})`}
            hint="The exact environment name in ServiceNow. Leave it alone: the Wizard picks it unless you change it."
            options={environmentChoices}
            value={crg.state[entry.stateKey].snowEnvironmentValue}
            onChange={(value) => crg.actions.updateEnvironment(entry.key, { snowEnvironmentValue: value })}
          />
        </div>
      ))}
    </details>
  );
}

/** Step 4: the environments and their windows. */
export default function EnvironmentsStep(props: EnvironmentsStepProps) {
  const { crg, session } = props;
  return (
    <div>
      <p className={styles.stepIntro}>Tick each environment this change goes to, then set when the work starts and ends. Each one can have its own system (configuration item); leave it empty to use the change's.</p>
      {session.mode === 'modify' ? <p className={styles.hint}>{MODIFY_ENVIRONMENT_NOTE}</p> : null}
      {DRAFT_ENVIRONMENTS.map((entry) => (
        <div key={entry.key} className={styles.card}>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={crg.state[entry.stateKey].isEnabled} onChange={(changeEvent) => crg.actions.updateEnvironment(entry.key, { isEnabled: changeEvent.target.checked })} />
            {ENVIRONMENT_DESCRIPTIONS[entry.label]}
          </label>
          {crg.state[entry.stateKey].isEnabled ? <EnvironmentFields crg={crg} entry={entry} /> : null}
        </div>
      ))}
      <EnvironmentOverrides {...props} />
    </div>
  );
}
