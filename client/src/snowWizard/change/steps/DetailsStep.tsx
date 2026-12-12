// DetailsStep.tsx — Step 2 "Tell us about the change": title, category, type and the people and system it belongs to.
//
// Category and type come from ServiceNow's own lists; people, groups and systems are picked from ServiceNow search
// results (Toolbox's SnowLookupField). Up to seven inputs show; the rest wait under "More options".

import { useId } from 'react';

import { SnowLookupField } from '../../../views/SnowHub/components/SnowLookupField.tsx';
import { DEFAULT_CONFLICT_RESOLUTION_TEXT } from '../../../views/SnowHub/conflictResolution.ts';
import type { SnowChoiceOptionMap } from '../../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import ChoiceSelect from '../ChoiceSelect.tsx';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import { rememberAssignmentGroup, useNewChangePrefill } from '../newChangePrefill.ts';
import styles from '../ChangeWizard.module.css';

/** Details also needs ServiceNow's choice lists, read once for the whole job. */
export interface DetailsStepProps extends ChangeStepProps {
  choiceOptions: SnowChoiceOptionMap;
}

/** A labelled text box or area writing straight to the draft. */
function TextEntry({ label, hint, value, isMultiline = false, onChange }: { label: string; hint: string; value: string; isMultiline?: boolean; onChange: (value: string) => void }) {
  const fieldId = useId();
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={fieldId}>{label}</label>
      <p className={styles.hint}>{hint}</p>
      {isMultiline
        ? <textarea id={fieldId} className={styles.textArea} value={value} onChange={(changeEvent) => onChange(changeEvent.target.value)} />
        : <input id={fieldId} className={styles.inputField} value={value} onChange={(changeEvent) => onChange(changeEvent.target.value)} />}
    </div>
  );
}

/**
 * "Conflict resolution": starts with the team's standard sentence (owner, 2026-12-12) and stays editable; once edited,
 * one click puts the standard sentence back.
 */
function ConflictResolutionEntry({ crg }: Pick<ChangeStepProps, 'crg'>) {
  const { state, actions } = crg;
  const isStandardWording = state.generatedConflictResolution === DEFAULT_CONFLICT_RESOLUTION_TEXT;
  return (
    <>
      <TextEntry label="Conflict resolution" hint="Says how clashes with other changes in the same window are handled. It starts with the team's standard wording." isMultiline value={state.generatedConflictResolution} onChange={(text) => actions.updateGeneratedField('conflictResolution', text)} />
      {isStandardWording ? null : (
        <div className={styles.buttonRow}>
          <button type="button" className={styles.secondaryButton} onClick={() => actions.updateGeneratedField('conflictResolution', DEFAULT_CONFLICT_RESOLUTION_TEXT)}>
            Use the standard wording
          </button>
        </div>
      )}
    </>
  );
}

/** The less common details, folded away. Opens itself while one of its texts is still empty. */
function MoreDetails({ crg }: Pick<ChangeStepProps, 'crg'>) {
  const { state, actions } = crg;
  const basicInfo = state.chgBasicInfo;
  const hasEmptyText = [state.generatedDescription, state.generatedJustification, state.generatedRiskImpact, state.generatedConflictResolution].some((text) => text.trim() === '');
  return (
    <details className={styles.moreOptions} open={hasEmptyText}>
      <summary>More options</summary>
      <TextEntry label="What is changing (description)" hint="Says what will be different. Copilot can write it." isMultiline value={state.generatedDescription} onChange={(text) => actions.updateGeneratedField('description', text)} />
      <TextEntry label="Why it is needed (justification)" hint="Says why you are doing it. Copilot can write it." isMultiline value={state.generatedJustification} onChange={(text) => actions.updateGeneratedField('justification', text)} />
      <TextEntry label="Risk and impact" hint="Says what could go wrong and who would notice. Copilot can write it." isMultiline value={state.generatedRiskImpact} onChange={(text) => actions.updateGeneratedField('riskImpact', text)} />
      <ConflictResolutionEntry crg={crg} />
      <SnowLookupField label="Change manager" hint="The person who manages the change process for it." shouldWarnWhenUnpicked tableName="sys_user" value={basicInfo.changeManager} onChange={(reference) => actions.setChgBasicInfo({ changeManager: reference })} />
      <SnowLookupField label="Tester" hint="The person who tests it." shouldWarnWhenUnpicked tableName="sys_user" value={basicInfo.tester} onChange={(reference) => actions.setChgBasicInfo({ tester: reference })} />
      <SnowLookupField label="Service manager" hint="The person who looks after the service." shouldWarnWhenUnpicked tableName="sys_user" value={basicInfo.serviceManager} onChange={(reference) => actions.setChgBasicInfo({ serviceManager: reference })} />
      <label className={styles.checkboxRow}>
        <input type="checkbox" checked={basicInfo.isExpedited} onChange={(changeEvent) => actions.setChgBasicInfo({ isExpedited: changeEvent.target.checked })} />
        This change is expedited
      </label>
      <p className={styles.hint}>Tick only if it must go faster than normal.</p>
    </details>
  );
}

/** Step 2: the change's own details. */
export default function DetailsStep(props: DetailsStepProps) {
  const { crg, choiceOptions, session } = props;
  const { state, actions } = crg;
  const basicInfo = state.chgBasicInfo;
  useNewChangePrefill(crg, session.mode === 'create');
  return (
    <div>
      <p className={styles.stepIntro}>Tell us what this change is and who it belongs to. Values marked “needed” must be set. For a person, group or system, type a few letters and click the right line in the list.</p>
      <TextEntry label="Title (needed)" hint="A short name for the change. People see it first." value={state.generatedShortDescription} onChange={(text) => actions.updateGeneratedField('shortDescription', text)} />
      <div className={styles.fieldRow}>
        <ChoiceSelect label="Category" isRequired hint="What kind of thing is changing. Pick from ServiceNow's list." options={choiceOptions.category ?? []} value={basicInfo.category} onChange={(value) => actions.setChgBasicInfo({ category: value })} />
        <ChoiceSelect label="Change type" isRequired hint="What kind of change this is. Pick from ServiceNow's list." options={choiceOptions.type ?? []} value={basicInfo.changeType} onChange={(value) => actions.setChgBasicInfo({ changeType: value })} />
      </div>
      <SnowLookupField
        label="Assignment group (needed)" hint="The team that owns the change." shouldWarnWhenUnpicked tableName="sys_user_group" value={basicInfo.assignmentGroup}
        onChange={(reference) => { actions.setChgBasicInfo({ assignmentGroup: reference }); if (session.mode === 'create') rememberAssignmentGroup(reference); }}
      />
      <SnowLookupField label="Owner (needed)" hint="The person in charge of the change." shouldWarnWhenUnpicked tableName="sys_user" value={basicInfo.assignedTo} onChange={(reference) => actions.setChgBasicInfo({ assignedTo: reference })} />
      <SnowLookupField label="Requested by" hint="The person who asked for it." shouldWarnWhenUnpicked tableName="sys_user" value={basicInfo.requestedBy} onChange={(reference) => actions.setChgBasicInfo({ requestedBy: reference })} />
      <SnowLookupField label="System (configuration item) (needed)" hint="The system that is changing." shouldWarnWhenUnpicked tableName="cmdb_ci" value={basicInfo.configItem} onChange={(reference) => actions.setChgBasicInfo({ configItem: reference })} />
      <MoreDetails crg={crg} />
    </div>
  );
}
