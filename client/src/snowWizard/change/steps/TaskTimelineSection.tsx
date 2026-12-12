// TaskTimelineSection.tsx — The tasks' timings: the "Time the tasks with Copilot" round (the "Just the task schedule"
// short cut), and "When does each task run?" on the "Copilot writes it" step, whose own round now times the tasks
// (owner, Dec 12) — with a small "Time just the new tasks" round for tasks added after the timings came in.
//
// The estimates go on the cards through the same writer the cards use, so the duration block on every task, the change's
// implementation plan and the task dates all come from one set of numbers. How each task runs — one after another, on
// stand-by for the whole window, alongside another task, not before a time — is the AI's first answer and the user's to
// change in the table (GH #475). Nothing is written to ServiceNow here.

import { formatMinutes } from '../../../views/SnowHub/ctaskDurations.ts';
import type { CtaskTemplate, TaskTimelinePlacement } from '../../../views/SnowHub/hooks/useCrgState.ts';
import styles from '../ChangeWizard.module.css';
import type { CrgHook } from '../changeDraft.ts';
import PromptRound, { type PromptRoundOutcome } from '../PromptRound.tsx';
import {
  applyTaskTimingReply, buildEnvironmentTimelines, buildTaskTimelinePrompt, describeTaskTiming, isTaskTimed, listTimelineOverruns, listUntimedCards,
  listUntimedTaskProblems, readTaskTimelineReply, type EnvironmentTimeline,
} from '../taskTimeline.ts';
import { readTaskPlacement } from '../taskPlacement.ts';
import { buildTaskTemplateData } from '../templateSave.ts';

// Where an untimed task is timed on the "Copilot writes it" step: by the writing round, or by the new-tasks round.
const TIMED_BY_WRITING_ROUND_TEXT = 'Copilot’s reply above times it.';
const TIMED_BY_NEW_TASKS_ROUND_TEXT = 'Use “Time just the new tasks” below.';

// The select's value for "alongside" carries the partner's title after this prefix.
const ALONGSIDE_VALUE_PREFIX = 'alongside:';

/** "22:00" from "2026-10-24T22:00", with the date when it differs from the window's first day. */
function formatTableClock(formDateTime: string, windowStartDate: string): string {
  const [datePart, timePart] = formDateTime.split('T');
  return datePart === windowStartDate.split('T')[0] ? timePart : `${datePart} ${timePart}`;
}

/** The select's value for a placement. */
function readRunValue(placement: TaskTimelinePlacement): string {
  return placement.runMode === 'alongside' ? `${ALONGSIDE_VALUE_PREFIX}${placement.alongsideTaskTitle ?? ''}` : placement.runMode;
}

/** A placement from the select's value, keeping the task's "not before" time. */
function readPlacementFromRunValue(runValue: string, notBeforeTime: string | undefined): TaskTimelinePlacement {
  const withTime = notBeforeTime ? { notBeforeTime } : {};
  if (runValue.startsWith(ALONGSIDE_VALUE_PREFIX)) return { runMode: 'alongside', alongsideTaskTitle: runValue.slice(ALONGSIDE_VALUE_PREFIX.length), ...withTime };
  return { runMode: runValue === 'wholeWindow' ? 'wholeWindow' : 'inOrder', ...withTime };
}

/** How one task runs: picked from the other tasks on this change, plus an optional earliest start. */
function RunsControl({ card, otherTitles, onChange }: { card: CtaskTemplate; otherTitles: string[]; onChange: (placement: TaskTimelinePlacement) => void }) {
  const placement = readTaskPlacement(card);
  const taskTitle = card.shortDescription.trim() || card.name;
  return (
    <div>
      <select
        className={styles.selectField}
        aria-label={`How “${taskTitle}” runs`}
        value={readRunValue(placement)}
        onChange={(changeEvent) => onChange(readPlacementFromRunValue(changeEvent.target.value, placement.notBeforeTime))}
      >
        <option value="inOrder">After the task before it</option>
        <option value="wholeWindow">Stand-by for the whole window</option>
        {otherTitles.map((otherTitle) => <option key={otherTitle} value={`${ALONGSIDE_VALUE_PREFIX}${otherTitle}`}>{`At the same time as “${otherTitle}”`}</option>)}
      </select>
      <label className={styles.hint}>
        {'Not before '}
        <input
          type="time"
          aria-label={`“${taskTitle}” starts no earlier than`}
          value={placement.notBeforeTime ?? ''}
          onChange={(changeEvent) => onChange({ ...placement, notBeforeTime: changeEvent.target.value || undefined })}
        />
      </label>
    </div>
  );
}

/** One change's tasks in the order they run, with their planned start and end and how each one runs. */
function TimelineTable({ timeline, onPlacementChange }: { timeline: EnvironmentTimeline; onPlacementChange: (card: CtaskTemplate, placement: TaskTimelinePlacement) => void }) {
  const windowLength = timeline.windowMinutes === null ? 'no window yet' : formatMinutes(timeline.windowMinutes);
  const taskTitles = timeline.schedule.map((scheduled) => scheduled.card.shortDescription.trim()).filter((title) => title !== '');
  return (
    <div>
      <h4 className={styles.cardTitle}>{`The ${timeline.label} change — window ${windowLength}`}</h4>
      <table className={styles.gridTable} aria-label={`${timeline.label} task timeline`}>
        <thead><tr><th>Task</th><th>Runs</th><th>Starts</th><th>Ends</th><th>Timing</th></tr></thead>
        <tbody>
          {timeline.schedule.map((scheduled) => (
            <tr key={scheduled.card.id}>
              <td>{scheduled.card.shortDescription}</td>
              <td>
                <RunsControl
                  card={scheduled.card}
                  otherTitles={taskTitles.filter((title) => title !== scheduled.card.shortDescription.trim())}
                  onChange={(placement) => onPlacementChange(scheduled.card, placement)}
                />
              </td>
              <td>{formatTableClock(scheduled.plannedStartDate, timeline.plannedStartDate)}</td>
              <td>{formatTableClock(scheduled.plannedEndDate, timeline.plannedStartDate)}</td>
              <td>{describeTaskTiming(scheduled.card)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Reads a timing reply onto the cards (the same writer the cards use); the message says what was read, the follow-up what is missing. */
function readTimingRoundReply(crg: CrgHook, replyText: string): PromptRoundOutcome {
  const { state, actions } = crg;
  const timingReply = readTaskTimelineReply(replyText, state.changeTasks, buildEnvironmentTimelines(state)[0]?.plannedStartDate ?? '');
  applyTaskTimingReply(actions.updateChangeTask, state.changeTasks, timingReply);
  return { message: timingReply.message, followUpPrompt: timingReply.followUpPrompt };
}

/** Each change's timeline table, and a warning for each change whose tasks run past its window. */
function TimelineTables({ crg }: { crg: CrgHook }) {
  const { state, actions } = crg;
  const timelines = buildEnvironmentTimelines(state).filter((timeline) => timeline.schedule.length > 0);
  /** Writes one task's new placement through the same writer the cards use. */
  function handlePlacementChange(card: CtaskTemplate, timelinePlacement: TaskTimelinePlacement): void {
    actions.updateChangeTask(card.id, { ...buildTaskTemplateData(card), timelinePlacement });
  }
  return (
    <>
      {timelines.map((timeline) => <TimelineTable key={timeline.label} timeline={timeline} onPlacementChange={handlePlacementChange} />)}
      {listTimelineOverruns(state).map((overrun) => <p key={overrun} className={styles.errorText}>{overrun}</p>)}
    </>
  );
}

/** The timing round and the schedule it produces. */
export default function TaskTimelineSection({ crg }: { crg: CrgHook }) {
  if (crg.state.changeTasks.length === 0) return null;
  return (
    <section className={styles.card} aria-label="Time the tasks with Copilot">
      <h3 className={styles.cardTitle}>⏱️ Time the tasks with Copilot</h3>
      <p className={styles.hint}>
        Every task needs how long it takes to do, to check, and to back out. The AI works it out from the tasks, the Jira
        work and what you have told us, and says which tasks run at the same time, which are only on stand-by, and which
        must wait for a set time. Change any of that under “Runs”.
      </p>
      <PromptRound promptText={buildTaskTimelinePrompt(crg.state)} readButtonLabel="Read the timings" onReadReply={(replyText) => readTimingRoundReply(crg, replyText)} />
      <TimelineTables crg={crg} />
    </section>
  );
}

/** "Time just the new tasks": the timing round for only the tasks added after the others were timed. */
function NewTasksTimingRound({ crg }: { crg: CrgHook }) {
  const untimedCards = listUntimedCards(crg.state.changeTasks);
  return (
    <div className={styles.card}>
      <h4 className={styles.cardTitle}>⏱️ Time just the new tasks</h4>
      <p className={styles.hint}>
        {`${untimedCards.length === 1 ? 'One task was' : `${untimedCards.length} tasks were`} added after the others were timed. `
          + 'This short round times only the new ones, so nothing else is asked again.'}
      </p>
      <PromptRound promptText={buildTaskTimelinePrompt(crg.state, untimedCards)} readButtonLabel="Read the timings" onReadReply={(replyText) => readTimingRoundReply(crg, replyText)} />
    </div>
  );
}

/**
 * "When does each task run?" on the "Copilot writes it" step: each change's tasks in its window, with the Runs and Not
 * before controls, once the writing round has timed them. A task added later is timed by a short round of its own, so
 * the step can never be stuck waiting on the whole writing round again. Nothing shows when the change has no tasks.
 */
export function TaskScheduleSection({ crg }: { crg: CrgHook }) {
  const { state } = crg;
  if (state.changeTasks.length === 0) return null;
  const hasAnyTimedTask = state.changeTasks.some(isTaskTimed);
  const hasUntimedTask = listUntimedCards(state.changeTasks).length > 0;
  const isNewTasksRoundOffered = hasAnyTimedTask && hasUntimedTask;
  const untimedProblems = listUntimedTaskProblems(state, isNewTasksRoundOffered ? TIMED_BY_NEW_TASKS_ROUND_TEXT : TIMED_BY_WRITING_ROUND_TEXT);
  return (
    <section className={styles.card} aria-label="When does each task run?">
      <h3 className={styles.cardTitle}>⏱️ When does each task run?</h3>
      {hasAnyTimedTask ? (
        <p className={styles.hint}>
          Copilot timed each task and said how it runs. Change any of that under “Runs”, or set a “Not before” time. Every
          change&apos;s tasks must fit inside its window.
        </p>
      ) : <p className={styles.hint}>Copilot&apos;s reply above also times every task. Once it is read, each task shows here with when it runs.</p>}
      <TimelineTables crg={crg} />
      {hasAnyTimedTask ? untimedProblems.map((problem) => <p key={problem} className={styles.errorText}>{problem}</p>) : null}
      {isNewTasksRoundOffered ? <NewTasksTimingRound crg={crg} /> : null}
    </section>
  );
}
