// TaskTemplatesSection.tsx — "Your saved tasks" on the templates screen: add, edit, duplicate, share or delete each saved task, or make one from a CTASK.
//
// A saved task can be built here from nothing, or from a CTASK found in ServiceNow — saved just as it is, or opened
// in the editor first. A saved task travels in the same task code Toolbox's "Share all" makes, so one person's saved tasks can go to
// another person's Wizard (or come over from Toolbox) by pasting a code or choosing a file below.

import { useId, useState } from 'react';

import { buildCtaskTemplatesShareFile, downloadShareFile, encodeCtaskTemplatesShareCode } from '../../views/SnowHub/ctaskTemplateShare.ts';
import { fetchCtaskAsTemplateData, type CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import CopyButton from '../shell/CopyButton.tsx';
import styles from './ChangeWizard.module.css';
import SnowTicketFinder from './SnowTicketFinder.tsx';
import TaskTemplateEditor from './TaskTemplateEditor.tsx';
import type { SnowTicketSummary } from './ticketSearch.ts';
import {
  buildBlankTaskTemplateSession, buildTaskDataFromTicket, buildTaskTemplateSession, buildTicketTemplateName, describeNoRoomForCtaskTemplate,
  type TaskTemplateEditorSession,
} from './ticketTemplates.ts';
import type { TemplateLibrary } from './useTemplateLibrary.ts';

/** "Assigned to Pat · goes on PRD" for one saved task. */
function describeSavedTask(ctaskTemplate: CtaskTemplate): string {
  const assigneeText = ctaskTemplate.assignedTo.displayName ? `Assigned to ${ctaskTemplate.assignedTo.displayName}` : 'No one assigned yet';
  const environmentText = ctaskTemplate.environmentKeys ? `goes on ${ctaskTemplate.environmentKeys.join(', ') || 'no change yet'}` : 'goes on every change';
  return `${assigneeText} · ${environmentText}`;
}

/** The code for one saved task, ready to copy. */
function TaskSharePanel({ ctaskTemplate }: { ctaskTemplate: CtaskTemplate }) {
  const codeFieldId = useId();
  const shareCode = encodeCtaskTemplatesShareCode([ctaskTemplate]);
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={codeFieldId}>{`Task code for “${ctaskTemplate.name}”`}</label>
      <textarea id={codeFieldId} className={styles.textArea} readOnly value={shareCode} />
      <p className={styles.hint}>Copy it and paste it into Teams or an email. The other person pastes it under “Add something someone shared”.</p>
      <div className={styles.buttonRow}><CopyButton text={shareCode} label="Copy the code" fallbackTargetId={codeFieldId} /></div>
    </div>
  );
}

/** One saved task with Edit, Duplicate, Share, Download and a two-step Delete. */
function SavedTaskCard({ ctaskTemplate, library, onEdit }: { ctaskTemplate: CtaskTemplate; library: TemplateLibrary; onEdit: () => void }) {
  const [isSharing, setIsSharing] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  return (
    <li className={styles.card}>
      <h3 className={styles.cardTitle}>{ctaskTemplate.name}</h3>
      <p className={styles.hint}>{describeSavedTask(ctaskTemplate)}</p>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} aria-label={`Edit ${ctaskTemplate.name}`} onClick={onEdit}>Edit</button>
        <button type="button" className={styles.secondaryButton} aria-label={`Duplicate ${ctaskTemplate.name}`} onClick={() => library.duplicateCtaskTemplate(ctaskTemplate.id)}>Duplicate</button>
        <button type="button" className={styles.secondaryButton} aria-expanded={isSharing} aria-label={`Share ${ctaskTemplate.name}`} onClick={() => setIsSharing(!isSharing)}>Share</button>
        <button type="button" className={styles.secondaryButton} aria-label={`Download ${ctaskTemplate.name}`} onClick={() => downloadShareFile(buildCtaskTemplatesShareFile([ctaskTemplate]))}>Download</button>
        <button type="button" className={styles.secondaryButton} aria-label={`Delete ${ctaskTemplate.name}`} onClick={() => setIsConfirmingDelete(true)}>Delete</button>
      </div>
      {isSharing ? <TaskSharePanel ctaskTemplate={ctaskTemplate} /> : null}
      {isConfirmingDelete ? (
        <div className={styles.buttonRow} role="alertdialog" aria-label={`Delete ${ctaskTemplate.name}?`}>
          <p className={styles.noticeText}>{`Delete “${ctaskTemplate.name}”? This cannot be undone.`}</p>
          <button type="button" className={styles.actionButton} onClick={() => library.deleteCtaskTemplate(ctaskTemplate.id)}>Yes, delete it</button>
          <button type="button" className={styles.secondaryButton} onClick={() => setIsConfirmingDelete(false)}>Keep it</button>
        </div>
      ) : null}
    </li>
  );
}

/** "Save as a template" and "Edit it first" for a CTASK found in ServiceNow. */
function useTaskTicketActions(library: TemplateLibrary, openEditor: (session: TaskTemplateEditorSession) => void) {
  const existingNames = library.ctaskTemplates.map((ctaskTemplate) => ctaskTemplate.name);
  async function saveAsIs(ticket: SnowTicketSummary): Promise<string> {
    const roomProblem = describeNoRoomForCtaskTemplate(library.ctaskTemplates.length);
    if (roomProblem) throw new Error(roomProblem);
    const taskData = buildTaskDataFromTicket(await fetchCtaskAsTemplateData(ticket.number));
    const templateName = buildTicketTemplateName(ticket, existingNames);
    library.saveCtaskTemplate(templateName, taskData);
    return `Saved ${ticket.number} as the saved task “${templateName}” ✓`;
  }
  async function editFirst(ticket: SnowTicketSummary): Promise<void> {
    const taskData = buildTaskDataFromTicket(await fetchCtaskAsTemplateData(ticket.number));
    openEditor({ templateId: null, name: buildTicketTemplateName(ticket, existingNames), taskData });
  }
  return { saveAsIs, editFirst };
}

/** "Your saved tasks". */
export default function TaskTemplatesSection({ library }: { library: TemplateLibrary }) {
  const [editorSession, setEditorSession] = useState<TaskTemplateEditorSession | null>(null);
  const [savedMessage, setSavedMessage] = useState('');
  const openEditor = (session: TaskTemplateEditorSession) => { setSavedMessage(''); setEditorSession(session); };
  const ticketActions = useTaskTicketActions(library, openEditor);
  return (
    <section aria-labelledby="saved-tasks-heading">
      <h3 id="saved-tasks-heading" className={styles.cardTitle}>Your saved tasks</h3>
      <p className={styles.hint}>A saved task fills in a task card for you. Add one here, make one from a CTASK, save one from any task card, or bring them over from Toolbox with its “Share all”.</p>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={() => openEditor(buildBlankTaskTemplateSession())}>Add a saved task</button>
      </div>
      {editorSession ? (
        <TaskTemplateEditor key={editorSession.templateId ?? `new-${editorSession.name}`} library={library} session={editorSession}
          onSaved={(message) => { setEditorSession(null); setSavedMessage(message); }} onCancel={() => setEditorSession(null)} />
      ) : null}
      {savedMessage ? <p className={styles.successText} role="status">{savedMessage}</p> : null}
      {library.ctaskTemplates.length === 0 ? <p className={styles.hint}>You have no saved tasks yet.</p> : null}
      <ul className={styles.itemList} aria-label="Saved tasks">
        {library.ctaskTemplates.map((ctaskTemplate) => (
          <SavedTaskCard key={ctaskTemplate.id} ctaskTemplate={ctaskTemplate} library={library} onEdit={() => openEditor(buildTaskTemplateSession(ctaskTemplate))} />
        ))}
      </ul>
      <SnowTicketFinder ticketKind="ctask" onSaveAsIs={ticketActions.saveAsIs} onEditFirst={ticketActions.editFirst} />
    </section>
  );
}
