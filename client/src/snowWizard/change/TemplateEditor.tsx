// TemplateEditor.tsx — Add or edit one change template on its own page, away from making a change: its name, picks, environments and tasks.
//
// It works on its own draft slot of Toolbox's useCrgState, so editing a template never touches a change in progress.
// It opens blank, on a saved template, or on a change found in ServiceNow ("Edit it first"), and saves through the
// screen's one template library — picks only, as every Wizard template is (templatePicks.ts).

import { useEffect, useId, useRef, useState } from 'react';

import { SnowLookupField } from '../../views/SnowHub/components/SnowLookupField.tsx';
import { useChangeTaskTypeOptions } from '../../views/SnowHub/hooks/useChangeTaskTypeOptions.ts';
import type { CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import { useCrgState } from '../../views/SnowHub/hooks/useCrgState.ts';
import { useSnowChoiceOptions, type SnowChoiceOptionMap } from '../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import shellStyles from '../shell/WizardShell.module.css';
import { MAIN_ASSESSMENT_QUESTIONS, MORE_ASSESSMENT_QUESTIONS } from './assessmentQuestions.ts';
import ChoiceSelect from './ChoiceSelect.tsx';
import { DRAFT_ENVIRONMENTS, readEnabledPlanEnvironments, type CrgHook } from './changeDraft.ts';
import styles from './ChangeWizard.module.css';
import TaskCard from './steps/TaskCard.tsx';
import { AddTaskControls } from './steps/TasksStep.tsx';
import { buildTemplateEditorSaveDraft, countNewTaskTemplates, readTemplateNameProblem } from './templateEditorDraft.ts';
import { TEMPLATE_KEEPS_TEXT } from './templatePicks.ts';
import { buildTaskTemplateData } from './templateSave.ts';
import { describeNoRoomForChgTemplate, type TemplateEditorSession } from './ticketTemplates.ts';
import type { TemplateLibrary } from './useTemplateLibrary.ts';

/** The editor's own draft slot: one template is edited at a time, and nothing else reads it. */
export const TEMPLATE_EDITOR_STORAGE_KEY = 'snowWizard:templateEditor';

const ENVIRONMENT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  REL: 'REL — the release (pre-production) environment',
  PRD: 'PRD — Production',
  PFIX: 'PFIX — the Production fix environment',
};
const TYPES_UNAVAILABLE_TEXT = 'ServiceNow’s task types are not available yet';

interface TemplateEditorProps {
  library: TemplateLibrary;
  session: TemplateEditorSession;
  /** Called after a save, with the sentence saying what was saved. */
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** The name the editor opens with. */
function readStartingName(session: TemplateEditorSession, library: TemplateLibrary): string {
  if (session.kind === 'existing') return library.templates.find((template) => template.id === session.templateId)?.name ?? '';
  if (session.kind === 'ticket') return session.suggestedName;
  return '';
}

/** Fills the editor's draft once, from wherever the session starts: a fresh slot, then the template or the ticket. */
function useSeedDraft(crg: CrgHook, session: TemplateEditorSession, library: TemplateLibrary) {
  const hasSeededRef = useRef(false);
  const { reset, applyTemplate, loadChgSnapshot } = crg.actions;
  useEffect(() => {
    if (hasSeededRef.current) return;
    hasSeededRef.current = true;
    reset();
    if (session.kind === 'ticket') loadChgSnapshot(session.chgSnapshot);
    if (session.kind !== 'existing') return;
    const template = library.templates.find((savedTemplate) => savedTemplate.id === session.templateId);
    if (template) applyTemplate(template, library.ctaskTemplates);
  }, [session, library.templates, library.ctaskTemplates, reset, applyTemplate, loadChgSnapshot]);
}

/** The change's own picks: category, type, and its people, group and system. */
function ChangePicks({ crg, choiceOptions }: { crg: CrgHook; choiceOptions: SnowChoiceOptionMap }) {
  const basicInfo = crg.state.chgBasicInfo;
  const setBasicInfo = crg.actions.setChgBasicInfo;
  return (
    <section className={styles.card} aria-label="The change">
      <h3 className={styles.cardTitle}>The change</h3>
      <div className={styles.fieldRow}>
        <ChoiceSelect label="Category" options={choiceOptions.category ?? []} value={basicInfo.category} onChange={(category) => setBasicInfo({ category })} />
        <ChoiceSelect label="Change type" options={choiceOptions.type ?? []} value={basicInfo.changeType} onChange={(changeType) => setBasicInfo({ changeType })} />
      </div>
      <SnowLookupField shouldWarnWhenUnpicked label="Assignment group" tableName="sys_user_group" value={basicInfo.assignmentGroup} onChange={(assignmentGroup) => setBasicInfo({ assignmentGroup })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Owner" tableName="sys_user" value={basicInfo.assignedTo} onChange={(assignedTo) => setBasicInfo({ assignedTo })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Requested by" tableName="sys_user" value={basicInfo.requestedBy} onChange={(requestedBy) => setBasicInfo({ requestedBy })} />
      <SnowLookupField shouldWarnWhenUnpicked label="System (configuration item)" tableName="cmdb_ci" value={basicInfo.configItem} onChange={(configItem) => setBasicInfo({ configItem })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Change manager" tableName="sys_user" value={basicInfo.changeManager} onChange={(changeManager) => setBasicInfo({ changeManager })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Tester" tableName="sys_user" value={basicInfo.tester} onChange={(tester) => setBasicInfo({ tester })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Service manager" tableName="sys_user" value={basicInfo.serviceManager} onChange={(serviceManager) => setBasicInfo({ serviceManager })} />
      <label className={styles.checkboxRow}>
        <input type="checkbox" checked={basicInfo.isExpedited} onChange={(changeEvent) => setBasicInfo({ isExpedited: changeEvent.target.checked })} />
        This change is expedited
      </label>
    </section>
  );
}

/** Every planning answer, each from its ServiceNow list. */
function PlanningAnswers({ crg, choiceOptions }: { crg: CrgHook; choiceOptions: SnowChoiceOptionMap }) {
  return (
    <section className={styles.card} aria-label="Planning answers">
      <h3 className={styles.cardTitle}>Planning answers</h3>
      <div className={styles.fieldRow}>
        {[...MAIN_ASSESSMENT_QUESTIONS, ...MORE_ASSESSMENT_QUESTIONS].map((assessmentQuestion) => (
          <ChoiceSelect key={assessmentQuestion.stateKey} label={assessmentQuestion.question} options={choiceOptions[assessmentQuestion.choiceListName] ?? []}
            value={crg.state.chgPlanningAssessment[assessmentQuestion.stateKey]}
            onChange={(value) => crg.actions.setChgPlanningAssessment({ [assessmentQuestion.stateKey]: value })} />
        ))}
      </div>
    </section>
  );
}

/** Which environments get a change, and each one's configuration item. Dates are never kept, so none are asked. */
function EnvironmentPicks({ crg }: { crg: CrgHook }) {
  return (
    <section className={styles.card} aria-label="Environments">
      <h3 className={styles.cardTitle}>Environments</h3>
      {DRAFT_ENVIRONMENTS.map((entry) => (
        <div key={entry.key} className={styles.fieldGroup}>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={crg.state[entry.stateKey].isEnabled} onChange={(changeEvent) => crg.actions.updateEnvironment(entry.key, { isEnabled: changeEvent.target.checked })} />
            {ENVIRONMENT_DESCRIPTIONS[entry.label]}
          </label>
          {crg.state[entry.stateKey].isEnabled ? (
            <SnowLookupField shouldWarnWhenUnpicked label={`System for ${entry.label} (configuration item)`} tableName="cmdb_ci" value={crg.state[entry.stateKey].configItem}
              onChange={(configItem) => crg.actions.updateEnvironment(entry.key, { configItem })} />
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** The template's tasks, as the same cards the change job uses (without the description, which is never kept). */
function TemplateTasks({ crg, library }: { crg: CrgHook; library: TemplateLibrary }) {
  const { typeOptions } = useChangeTaskTypeOptions();
  const { state, actions } = crg;
  const enabledEnvironments = readEnabledPlanEnvironments(state);
  const updateTask = (updatedTask: CtaskTemplate) => actions.updateChangeTask(updatedTask.id, buildTaskTemplateData(updatedTask));
  return (
    <section className={styles.card} aria-label="Tasks">
      <h3 className={styles.cardTitle}>Tasks</h3>
      {state.changeTasks.length === 0 ? <p className={styles.hint}>No tasks yet. A change made from this template starts with the tasks you add here.</p> : null}
      <ol className={styles.itemList} aria-label="Template tasks">
        {state.changeTasks.map((task, taskIndex) => (
          <TaskCard key={task.id} task={task} taskIndex={taskIndex} taskCount={state.changeTasks.length} typeOptions={typeOptions}
            typeUnavailableText={TYPES_UNAVAILABLE_TEXT} enabledEnvironments={enabledEnvironments} isEnvironmentChoiceShown={enabledEnvironments.length > 1}
            isExistingTask={false} isDescriptionShown={false} onChange={updateTask} onMove={(offset) => actions.moveChangeTask(task.id, offset)}
            onRemove={() => actions.removeChangeTask(task.id)} onSaveAsTemplate={(templateName) => library.saveCtaskTemplate(templateName, buildTaskTemplateData(task))} />
        ))}
      </ol>
      <AddTaskControls crg={crg} library={library} />
    </section>
  );
}

/** Checks the name and the room, then saves; returns the problem to show, or null once saved. */
function saveTemplate(crg: CrgHook, library: TemplateLibrary, session: TemplateEditorSession, name: string): string | null {
  const editingTemplateId = session.kind === 'existing' ? session.templateId : null;
  const nameProblem = readTemplateNameProblem(name, library.templates, editingTemplateId);
  if (nameProblem) return nameProblem;
  const saveDraft = buildTemplateEditorSaveDraft(crg.state, library.ctaskTemplates);
  // An edit takes no new place in the library; a new template does.
  const changeTemplateCount = editingTemplateId ? 0 : library.templates.length;
  const roomProblem = describeNoRoomForChgTemplate(changeTemplateCount, library.ctaskTemplates.length, countNewTaskTemplates(saveDraft, library.ctaskTemplates));
  if (roomProblem) return roomProblem;
  library.saveDraftAsTemplate(name.trim(), saveDraft, editingTemplateId ?? undefined);
  return null;
}

/** The heading for the session. */
function readEditorTitle(session: TemplateEditorSession): string {
  if (session.kind === 'existing') return 'Edit a template';
  if (session.kind === 'ticket') return 'A new template from an existing change';
  return 'A new template';
}

/** The template editor page. */
export default function TemplateEditor({ library, session, onSaved, onCancel }: TemplateEditorProps) {
  const nameFieldId = useId();
  const crg = useCrgState({ storageKey: TEMPLATE_EDITOR_STORAGE_KEY });
  const { choiceOptions } = useSnowChoiceOptions();
  const [name, setName] = useState(() => readStartingName(session, library));
  const [problemText, setProblemText] = useState<string | null>(null);
  useSeedDraft(crg, session, library);

  function handleSave() {
    const saveProblem = saveTemplate(crg, library, session, name);
    if (saveProblem) { setProblemText(saveProblem); return; }
    onSaved(`Saved “${name.trim()}” ✓`);
  }

  return (
    <section aria-labelledby="template-editor-heading">
      <h2 id="template-editor-heading" className={shellStyles.cardTitle}>{readEditorTitle(session)}</h2>
      <p className={styles.stepIntro}>{TEMPLATE_KEEPS_TEXT}</p>
      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor={nameFieldId}>Template name</label>
        <input id={nameFieldId} className={styles.inputField} value={name} onChange={(changeEvent) => setName(changeEvent.target.value)} />
      </div>
      <ChangePicks crg={crg} choiceOptions={choiceOptions} />
      <PlanningAnswers crg={crg} choiceOptions={choiceOptions} />
      <EnvironmentPicks crg={crg} />
      <TemplateTasks crg={crg} library={library} />
      {problemText ? <p className={styles.errorText} role="alert">{problemText}</p> : null}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={handleSave}>Save the template</button>
        <button type="button" className={styles.secondaryButton} onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
