// ticketTemplates.test.ts — Checks turning a CHG into a template draft, naming templates made from tickets, and room checks.

import { describe, expect, it } from 'vitest';

import type { CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';
import {
  buildBlankTaskTemplateSession,
  buildTaskDataFromTicket,
  buildTaskTemplateSession,
  buildTemplateDraftFromChgSnapshot,
  buildTicketTemplateName,
  describeNoRoomForChgTemplate,
  describeNoRoomForCtaskTemplate,
} from './ticketTemplates.ts';

function buildTask(shortDescription: string): CtaskTemplate {
  return {
    id: `task-${shortDescription}`, name: shortDescription, createdAt: '2026-12-01', shortDescription, description: '',
    assignmentGroup: { sysId: '', displayName: '' }, assignedTo: { sysId: '', displayName: '' },
    plannedStartDate: '', plannedEndDate: '', closeNotes: '',
  };
}

describe('buildTemplateDraftFromChgSnapshot', () => {
  it('reads the CHG record and keeps its tasks', () => {
    const draft = buildTemplateDraftFromChgSnapshot({
      chgRecord: {
        category: { value: 'software', display_value: 'Software' },
        type: { value: 'normal', display_value: 'Normal' },
        assignment_group: { value: 'group-1', display_value: 'ESI' },
        implementation_plan: { value: 'Run the deploy job', display_value: 'Run the deploy job' },
      },
      changeTasks: [buildTask('Deploy'), buildTask('Smoke test')],
    });
    expect(draft.chgBasicInfo.category).toBe('software');
    expect(draft.chgBasicInfo.changeType).toBe('normal');
    expect(draft.chgBasicInfo.assignmentGroup).toEqual({ sysId: 'group-1', displayName: 'ESI' });
    expect(draft.chgPlanningContent.implementationPlan).toBe('Run the deploy job');
    expect(draft.changeTasks.map((task) => task.shortDescription)).toEqual(['Deploy', 'Smoke test']);
  });
});

describe('buildTicketTemplateName', () => {
  const ticket = { number: 'CHG0012345', shortDescription: 'ESI monthly deploy' };

  it('uses the short description', () => {
    expect(buildTicketTemplateName(ticket, [])).toBe('ESI monthly deploy');
  });

  it('uses the number when there is no short description', () => {
    expect(buildTicketTemplateName({ number: 'CHG1', shortDescription: '  ' }, [])).toBe('CHG1');
  });

  it('adds the number, then a counter, when the name is taken', () => {
    expect(buildTicketTemplateName(ticket, ['esi monthly deploy'])).toBe('ESI monthly deploy (CHG0012345)');
    expect(buildTicketTemplateName(ticket, ['ESI monthly deploy', 'ESI monthly deploy (CHG0012345)'])).toBe('ESI monthly deploy (CHG0012345) 2');
    expect(buildTicketTemplateName({ number: 'CHG1', shortDescription: '' }, ['CHG1', 'CHG1 2'])).toBe('CHG1 3');
  });
});

describe('room checks', () => {
  it('refuses a CHG template when the library is full', () => {
    expect(describeNoRoomForChgTemplate(20, 0, 0)).toMatch(/20 CHG templates/);
  });

  it('refuses a CHG template whose tasks would not fit', () => {
    expect(describeNoRoomForChgTemplate(1, 98, 3)).toMatch(/room for 2 more CTASK templates/);
  });

  it('allows a template that fits', () => {
    expect(describeNoRoomForChgTemplate(19, 97, 3)).toBeNull();
    expect(describeNoRoomForCtaskTemplate(99)).toBeNull();
    expect(describeNoRoomForCtaskTemplate(100)).toMatch(/100 CTASK templates/);
  });
});

describe('saved task sessions', () => {
  it('opens a saved task with its values and without its identity', () => {
    const session = buildTaskTemplateSession({ ...buildTask('Deploy'), sourceTemplateId: 'x' });
    expect(session.templateId).toBe('task-Deploy');
    expect(session.name).toBe('Deploy');
    expect(session.taskData).not.toHaveProperty('id');
    expect(session.taskData).not.toHaveProperty('sourceTemplateId');
  });

  it('starts a blank saved task', () => {
    expect(buildBlankTaskTemplateSession()).toMatchObject({ templateId: null, name: '', taskData: { shortDescription: '' } });
  });

  it('drops the dates from a CTASK read from ServiceNow', () => {
    const { id: _id, name: _name, createdAt: _createdAt, ...taskData } = { ...buildTask('Deploy'), plannedStartDate: '2026-12-01T10:00', plannedEndDate: '2026-12-01T11:00' };
    expect(buildTaskDataFromTicket(taskData)).toMatchObject({ shortDescription: 'Deploy', plannedStartDate: '', plannedEndDate: '' });
  });
});
