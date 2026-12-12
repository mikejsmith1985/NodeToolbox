// TaskTemplateEditor.tsx — Add or edit one saved task (a CTASK template) on its own: its name, words, type and people.
//
// A saved task fills in a task card on any change, so everything picked here comes from ServiceNow's own lists, as on
// the card itself. Dates are never kept: a task's timing belongs to the change it ends up on.

import { useId, useState } from 'react';

import { SnowLookupField } from '../../views/SnowHub/components/SnowLookupField.tsx';
import { useChangeTaskTypeOptions } from '../../views/SnowHub/hooks/useChangeTaskTypeOptions.ts';
import type { CtaskTemplateData } from '../../views/SnowHub/hooks/useCrgState.ts';
import ChoiceSelect from './ChoiceSelect.tsx';
import styles from './ChangeWizard.module.css';
import { describeNoRoomForCtaskTemplate, type TaskTemplateEditorSession } from './ticketTemplates.ts';
import type { TemplateLibrary } from './useTemplateLibrary.ts';

interface TaskTemplateEditorProps {
  library: TemplateLibrary;
  session: TaskTemplateEditorSession;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

const TYPES_UNAVAILABLE_TEXT = 'ServiceNow’s task types are not available yet';

/** What is wrong with the name, or null: it must not be blank or another saved task's name. */
function readTaskNameProblem(name: string, library: TemplateLibrary, editingTemplateId: string | null): string | null {
  const wantedName = name.trim().toLowerCase();
  if (wantedName === '') return 'Give the saved task a name.';
  const clashingTask = library.ctaskTemplates.find((ctaskTemplate) => ctaskTemplate.id !== editingTemplateId && ctaskTemplate.name.trim().toLowerCase() === wantedName);
  return clashingTask ? `“${clashingTask.name}” is already a saved task. Pick another name.` : null;
}

/** Checks the name and the room, then saves; returns the problem to show, or null once saved. */
function saveTaskTemplate(library: TemplateLibrary, session: TaskTemplateEditorSession, name: string, taskData: CtaskTemplateData): string | null {
  const nameProblem = readTaskNameProblem(name, library, session.templateId);
  if (nameProblem) return nameProblem;
  const savedData = { ...taskData, plannedStartDate: '', plannedEndDate: '' };
  if (session.templateId) {
    library.updateCtaskTemplate(session.templateId, savedData, name.trim());
    return null;
  }
  const roomProblem = describeNoRoomForCtaskTemplate(library.ctaskTemplates.length);
  if (roomProblem) return roomProblem;
  library.saveCtaskTemplate(name.trim(), savedData);
  return null;
}

/** A labelled text box or area. */
function TextEntry({ label, value, isMultiline = false, onChange }: { label: string; value: string; isMultiline?: boolean; onChange: (value: string) => void }) {
  const fieldId = useId();
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={fieldId}>{label}</label>
      {isMultiline
        ? <textarea id={fieldId} className={styles.textArea} value={value} onChange={(changeEvent) => onChange(changeEvent.target.value)} />
        : <input id={fieldId} className={styles.inputField} value={value} onChange={(changeEvent) => onChange(changeEvent.target.value)} />}
    </div>
  );
}

/** The saved-task editor card. */
export default function TaskTemplateEditor({ library, session, onSaved, onCancel }: TaskTemplateEditorProps) {
  const { typeOptions } = useChangeTaskTypeOptions();
  const [name, setName] = useState(session.name);
  const [taskData, setTaskData] = useState<CtaskTemplateData>(session.taskData);
  const [problemText, setProblemText] = useState<string | null>(null);
  const updateTaskData = (update: Partial<CtaskTemplateData>) => setTaskData((previousData) => ({ ...previousData, ...update }));

  function handleSave() {
    const saveProblem = saveTaskTemplate(library, session, name, taskData);
    if (saveProblem) { setProblemText(saveProblem); return; }
    onSaved(`Saved task “${name.trim()}” ✓`);
  }

  return (
    <div className={styles.card} role="group" aria-label={session.templateId ? 'Edit a saved task' : 'A new saved task'}>
      <h3 className={styles.cardTitle}>{session.templateId ? 'Edit a saved task' : 'A new saved task'}</h3>
      <TextEntry label="Saved task name" value={name} onChange={setName} />
      <TextEntry label="Short description" value={taskData.shortDescription} onChange={(shortDescription) => updateTaskData({ shortDescription })} />
      <TextEntry label="Description" isMultiline value={taskData.description} onChange={(description) => updateTaskData({ description })} />
      <ChoiceSelect label="Task type" options={typeOptions} value={taskData.changeTaskType ?? ''} unavailableText={TYPES_UNAVAILABLE_TEXT}
        onChange={(changeTaskType) => updateTaskData({ changeTaskType })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Assignment group" tableName="sys_user_group" value={taskData.assignmentGroup} onChange={(assignmentGroup) => updateTaskData({ assignmentGroup })} />
      <SnowLookupField shouldWarnWhenUnpicked label="Assigned to" tableName="sys_user" value={taskData.assignedTo} onChange={(assignedTo) => updateTaskData({ assignedTo })} />
      {problemText ? <p className={styles.errorText} role="alert">{problemText}</p> : null}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={handleSave}>Save the task</button>
        <button type="button" className={styles.secondaryButton} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
