// TaskCard.tsx — One task the user builds: what it is, its type, who does it, which changes get it, and its own buttons.
//
// Every value that must match ServiceNow exactly is picked from ServiceNow's own lists (the task type list, the group
// and people look-ups), never typed. The configuration item is not asked for: every task takes the change's own.
// Fewer choices per screen (UX review, Dec 12): a finished card folds to one line with an Edit button, each box says
// in one line what it is for, the change ticks show only when there is more than one change, and the rarely used
// buttons (order, save as template, remove) sit behind "More".

import { useId, useState } from 'react';

import { SnowLookupField } from '../../../views/SnowHub/components/SnowLookupField.tsx';
import type { CtaskTemplate } from '../../../views/SnowHub/hooks/useCrgState.ts';
import type { SnowChoiceOption } from '../../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import ChoiceSelect from '../ChoiceSelect.tsx';
import styles from '../ChangeWizard.module.css';
import { PLAN_ENVIRONMENT_KEYS, readTaskEnvironmentTicks, toggleTaskEnvironment, type PlanEnvironmentKey } from '../ctaskEnvironmentPlan.ts';
import { describeTaskCard, describeTaskSummaryLine, isTaskCardComplete } from '../taskCards.ts';
import { describeTaskTiming } from '../taskTimeline.ts';

/** Everything one card needs, and the ways it can change. */
export interface TaskCardProps {
  task: CtaskTemplate;
  taskIndex: number;
  taskCount: number;
  typeOptions: readonly SnowChoiceOption[];
  /** Shown in the type list while ServiceNow's task types are not available. */
  typeUnavailableText: string;
  enabledEnvironments: readonly PlanEnvironmentKey[];
  /** A new change is one change per environment, so each task says which it goes on; a modify edits one change. */
  isEnvironmentChoiceShown: boolean;
  /** A task the change already has: edits update it, and it cannot be removed here. */
  isExistingTask: boolean;
  onChange: (updatedTask: CtaskTemplate) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
  /** Saves the card as a reusable task template under the name given. */
  onSaveAsTemplate: (templateName: string) => void;
  /** False in the template editor: a template never keeps a task's description, so the box is not offered. */
  isDescriptionShown?: boolean;
}

// One line under each box, from the user guide's "What each box is for" table (Step 5).
const BOX_HINTS = {
  shortDescription: 'The task’s name, such as Smoke test the payments page.',
  description: 'What to do, step by step.',
  taskType: 'What kind of task it is, from ServiceNow’s list.',
  assignmentGroup: 'The team that does the task. It starts as the change’s own group.',
  assignedTo: 'The person who does the task.',
  environments: 'The task goes only on the ticked changes.',
} as const;
const CONFIGURATION_ITEM_NOTE = 'The system is the change’s own, so there is nothing to pick here.';

/** The short description and the longer description. */
function TaskWords({ task, onChange, isDescriptionShown = true }: Pick<TaskCardProps, 'task' | 'onChange' | 'isDescriptionShown'>) {
  const titleFieldId = useId();
  const descriptionFieldId = useId();
  return (
    <>
      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor={titleFieldId}>Short description (needed)</label>
        <input id={titleFieldId} className={styles.inputField} value={task.shortDescription} placeholder="For example: Smoke test the payments page"
          onChange={(changeEvent) => onChange({ ...task, shortDescription: changeEvent.target.value })} />
        <p className={styles.hint}>{BOX_HINTS.shortDescription}</p>
      </div>
      {isDescriptionShown ? (
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={descriptionFieldId}>Description</label>
          <textarea id={descriptionFieldId} className={styles.textArea} value={task.description} placeholder="What to do, step by step"
            onChange={(changeEvent) => onChange({ ...task, description: changeEvent.target.value })} />
          <p className={styles.hint}>{BOX_HINTS.description}</p>
        </div>
      ) : null}
    </>
  );
}

/** The tick boxes for which environment's change gets this task. */
function TaskEnvironmentTicks({ task, taskIndex, enabledEnvironments, onChange }: Pick<TaskCardProps, 'task' | 'taskIndex' | 'enabledEnvironments' | 'onChange'>) {
  const ticks = readTaskEnvironmentTicks(task, enabledEnvironments);
  const taskLabel = describeTaskCard(task, taskIndex);
  return (
    <fieldset className={styles.fieldGroup}>
      <legend className={styles.fieldLabel}>Which changes get this task?</legend>
      {enabledEnvironments.map((environmentKey) => (
        <label key={environmentKey} className={styles.checkboxRow}>
          <input type="checkbox" aria-label={`${taskLabel} on ${environmentKey}`} checked={ticks[environmentKey]}
            onChange={() => onChange({ ...task, environmentKeys: toggleTaskEnvironment(task, environmentKey, enabledEnvironments) })} />
          {`The ${environmentKey} change`}
        </label>
      ))}
      <p className={styles.hint}>{BOX_HINTS.environments}</p>
    </fieldset>
  );
}

/** "Save as task template": asks for a name (starting from the short description) and confirms. */
function SaveAsTaskTemplate({ task, taskIndex, onSaveAsTemplate }: Pick<TaskCardProps, 'task' | 'taskIndex' | 'onSaveAsTemplate'>) {
  const nameFieldId = useId();
  const [templateName, setTemplateName] = useState<string | null>(null);
  const [savedName, setSavedName] = useState('');
  if (templateName === null) {
    return (
      <span className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} onClick={() => setTemplateName(describeTaskCard(task, taskIndex))}>Save as task template</button>
        {savedName ? <span className={styles.successText} role="status">{`Saved ✓ “${savedName}” is in your saved tasks.`}</span> : null}
      </span>
    );
  }
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={nameFieldId}>Name this task template</label>
      <input id={nameFieldId} className={styles.inputField} value={templateName} onChange={(changeEvent) => setTemplateName(changeEvent.target.value)} />
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} disabled={templateName.trim() === ''}
          onClick={() => { onSaveAsTemplate(templateName.trim()); setSavedName(templateName.trim()); setTemplateName(null); }}>Save task template</button>
        <button type="button" className={styles.secondaryButton} onClick={() => setTemplateName(null)}>Cancel</button>
      </div>
    </div>
  );
}

/** Move up / Move down / Save as task template / Remove, folded behind "More" — most cards never need them. */
function TaskMoreActions(props: TaskCardProps) {
  const { task, taskIndex, taskCount, isExistingTask, onMove, onRemove } = props;
  const taskLabel = describeTaskCard(task, taskIndex);
  return (
    <details className={styles.moreOptions}>
      <summary aria-label={`More for ${taskLabel}`}>More</summary>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} aria-label={`Move ${taskLabel} up`} disabled={taskIndex === 0} onClick={() => onMove(-1)}>Move up</button>
        <button type="button" className={styles.secondaryButton} aria-label={`Move ${taskLabel} down`} disabled={taskIndex === taskCount - 1} onClick={() => onMove(1)}>Move down</button>
        {isExistingTask ? null : <button type="button" className={styles.secondaryButton} aria-label={`Remove ${taskLabel}`} onClick={onRemove}>Remove</button>}
      </div>
      <SaveAsTaskTemplate task={task} taskIndex={taskIndex} onSaveAsTemplate={props.onSaveAsTemplate} />
    </details>
  );
}

/** True when the card goes on at least one of the changes in use. */
function isOnAnyChange(task: CtaskTemplate, enabledEnvironments: readonly PlanEnvironmentKey[]): boolean {
  const ticks = readTaskEnvironmentTicks(task, enabledEnvironments);
  return PLAN_ENVIRONMENT_KEYS.some((environmentKey) => ticks[environmentKey]);
}

/**
 * Whether the card shows "Which changes get this task?". With only one change there is nothing to choose: a task goes
 * on it by default. The ticks still show for a card that is on no change at all (a saved task made for another
 * environment), so it can never be stuck.
 */
function readIsEnvironmentChoiceVisible({ task, enabledEnvironments, isEnvironmentChoiceShown }: TaskCardProps): boolean {
  if (!isEnvironmentChoiceShown) return false;
  return enabledEnvironments.length > 1 || !isOnAnyChange(task, enabledEnvironments);
}

/** The changes a folded card's summary names; none when the card offers no choice of change. */
function readSummaryEnvironments(props: TaskCardProps): PlanEnvironmentKey[] {
  if (!props.isEnvironmentChoiceShown || props.enabledEnvironments.length < 2) return [];
  const ticks = readTaskEnvironmentTicks(props.task, props.enabledEnvironments);
  return props.enabledEnvironments.filter((environmentKey) => ticks[environmentKey]);
}

/** Every box of an open card. */
function TaskFields(props: TaskCardProps) {
  const { task, taskIndex, typeOptions, typeUnavailableText, onChange } = props;
  return (
    <>
      <TaskWords task={task} onChange={onChange} isDescriptionShown={props.isDescriptionShown} />
      <ChoiceSelect label="Task type" options={typeOptions} value={task.changeTaskType ?? ''} unavailableText={typeUnavailableText}
        onChange={(changeTaskType) => onChange({ ...task, changeTaskType })} />
      <p className={styles.hint}>{BOX_HINTS.taskType}</p>
      <SnowLookupField shouldWarnWhenUnpicked label="Assignment group" tableName="sys_user_group" value={task.assignmentGroup} onChange={(assignmentGroup) => onChange({ ...task, assignmentGroup })} />
      <p className={styles.hint}>{BOX_HINTS.assignmentGroup}</p>
      <SnowLookupField shouldWarnWhenUnpicked label="Assigned to" tableName="sys_user" value={task.assignedTo} onChange={(assignedTo) => onChange({ ...task, assignedTo })} />
      <p className={styles.hint}>{BOX_HINTS.assignedTo}</p>
      <p className={styles.hint}>{CONFIGURATION_ITEM_NOTE}</p>
      <p className={styles.hint}>{describeTaskTiming(task) ? `⏱️ Timing: ${describeTaskTiming(task)}` : '⏱️ No timing yet. Copilot works it out.'}</p>
      {readIsEnvironmentChoiceVisible(props) ? <TaskEnvironmentTicks task={task} taskIndex={taskIndex} enabledEnvironments={props.enabledEnvironments} onChange={onChange} /> : null}
    </>
  );
}

/**
 * One task card. A card that is finished when it first shows (a saved task, or coming back to this step) starts folded
 * to one line; a new or unfinished card starts open. It never folds by itself while the user is typing: "Done" folds it.
 */
export default function TaskCard(props: TaskCardProps) {
  const { task, taskIndex, typeOptions, isExistingTask } = props;
  const isComplete = isTaskCardComplete(task);
  const [isOpen, setIsOpen] = useState(() => !isComplete);
  const taskLabel = describeTaskCard(task, taskIndex);
  const isFolded = !isOpen && isComplete;
  if (isFolded) {
    const typeLabel = typeOptions.find((typeOption) => typeOption.value === task.changeTaskType)?.label ?? task.changeTaskType ?? '';
    return (
      <li className={styles.card}>
        <div className={styles.buttonRow}>
          <h3 className={styles.cardTitle}>{describeTaskSummaryLine(task, taskIndex, typeLabel, readSummaryEnvironments(props))}</h3>
          <button type="button" className={styles.secondaryButton} aria-label={`Edit ${taskLabel}`} onClick={() => setIsOpen(true)}>Edit</button>
        </div>
        <TaskMoreActions {...props} />
      </li>
    );
  }
  return (
    <li className={styles.card}>
      <h3 className={styles.cardTitle}>{`Task ${taskIndex + 1}: ${taskLabel}`}</h3>
      {isExistingTask ? <p className={styles.hint}>Already on this change. Your edits update it.</p> : null}
      <TaskFields {...props} />
      {isComplete ? (
        <div className={styles.buttonRow}>
          <button type="button" className={styles.secondaryButton} aria-label={`Done with ${taskLabel}`} onClick={() => setIsOpen(false)}>Done</button>
        </div>
      ) : null}
      <TaskMoreActions {...props} />
    </li>
  );
}
