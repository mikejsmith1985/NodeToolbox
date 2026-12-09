// TemplateLibraryManagement.test.tsx — Proves templates and saved tasks can be added, edited, duplicated and made from tickets on "Your templates".

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CrgTemplate, CtaskTemplate } from '../../views/SnowHub/hooks/useCrgState.ts';

// ServiceNow is the only thing faked: each Table API path answers as a real instance would.
const { mockSnowFetch } = vi.hoisted(() => ({ mockSnowFetch: vi.fn() }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: mockSnowFetch }));

import TemplatesScreen from './TemplatesScreen.tsx';
import { useTemplateLibrary } from './useTemplateLibrary.ts';

const BLANK = { sysId: '', displayName: '' };
const SAVED_TASK = {
  id: 'ctask-1', name: 'Checkout', createdAt: '', shortDescription: 'Checkout', description: '', assignmentGroup: BLANK, assignedTo: BLANK,
  plannedStartDate: '', plannedEndDate: '', closeNotes: '',
} as CtaskTemplate;
const TEMPLATE = {
  id: 'tpl-1', name: 'Monthly', createdAt: '2026-10-01T00:00:00.000Z',
  chgBasicInfo: { category: 'software', changeType: 'normal', environment: '', requestedBy: BLANK, configItem: BLANK, assignmentGroup: { sysId: 'grp-1', displayName: 'ESI' }, assignedTo: BLANK, changeManager: BLANK, tester: BLANK, serviceManager: BLANK, isExpedited: false },
  chgPlanningAssessment: {}, chgPlanningContent: { implementationPlan: '', backoutPlan: '', testPlan: '' }, ctaskTemplateIds: ['ctask-1'],
} as unknown as CrgTemplate;

const FOUND_CHANGE_ROW = { number: 'CHG0012345', short_description: 'ESI monthly deploy', state: 'Closed', assignment_group: 'ESI', sys_created_on: '2026-11-01', change_request: '' };
const FOUND_CHANGE_RECORD = {
  sys_id: { value: 'chg-sys-1', display_value: 'chg-sys-1' },
  number: { value: 'CHG0012345', display_value: 'CHG0012345' },
  category: { value: 'software', display_value: 'Software' },
  assignment_group: { value: 'grp-9', display_value: 'Release Team' },
  implementation_plan: { value: 'Unique plan text', display_value: 'Unique plan text' },
};
const FOUND_TASK_RECORD = {
  number: { value: 'CTASK0099', display_value: 'CTASK0099' },
  short_description: { value: 'Smoke test', display_value: 'Smoke test' },
  description: { value: 'Open the page', display_value: 'Open the page' },
  assignment_group: { value: 'grp-9', display_value: 'Release Team' },
  start_date: { value: '2026-11-01 10:00:00', display_value: '2026-11-01 10:00:00' },
};

/** Answers each ServiceNow path the screen asks for. */
function answerServiceNow(requestPath: string): Promise<unknown> {
  if (requestPath.includes('/change_request?') && requestPath.includes('sysparm_fields=number')) return Promise.resolve({ result: [FOUND_CHANGE_ROW] });
  if (requestPath.includes('/change_request?')) return Promise.resolve({ result: [FOUND_CHANGE_RECORD] });
  if (requestPath.includes('/change_task?') && requestPath.includes('sysparm_display_value=true')) {
    return Promise.resolve({ result: [{ number: 'CTASK0099', short_description: 'Smoke test', change_request: 'CHG0012345' }] });
  }
  if (requestPath.includes('/change_task?')) return Promise.resolve({ result: [FOUND_TASK_RECORD] });
  return Promise.resolve({ result: [] });
}

function Harness() {
  return <TemplatesScreen library={useTemplateLibrary()} onUseTemplate={vi.fn()} onBack={vi.fn()} />;
}

const readStoredTemplates = () => JSON.parse(localStorage.getItem('ntbx-crg-templates') ?? '[]') as CrgTemplate[];
const readStoredTasks = () => JSON.parse(localStorage.getItem('ntbx-ctask-templates') ?? '[]') as CtaskTemplate[];

/** Types a search into the named finder and runs it. */
function searchFor(fieldName: string, searchText: string) {
  fireEvent.change(screen.getByRole('textbox', { name: fieldName }), { target: { value: searchText } });
  const finderCard = screen.getByRole('textbox', { name: fieldName }).closest('form') as HTMLFormElement;
  fireEvent.click(within(finderCard).getByRole('button', { name: 'Search' }));
}

describe('Your templates — managing change templates', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ntbx-crg-templates', JSON.stringify([TEMPLATE]));
    localStorage.setItem('ntbx-ctask-templates', JSON.stringify([SAVED_TASK]));
    mockSnowFetch.mockReset();
    mockSnowFetch.mockImplementation(answerServiceNow);
  });
  afterEach(() => vi.restoreAllMocks());

  it('adds a new template from a blank editor', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a template' }));
    expect(screen.getByRole('heading', { name: 'A new template' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Hotfix' } });
    fireEvent.click(screen.getByLabelText('This change is expedited'));
    fireEvent.click(screen.getByRole('button', { name: 'Save the template' }));
    expect(await screen.findByText('Saved “Hotfix” ✓')).toBeTruthy();
    await waitFor(() => expect(readStoredTemplates().find((template) => template.name === 'Hotfix')?.chgBasicInfo.isExpedited).toBe(true));
  });

  it('will not save a template without a name, or under another template’s name', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a template' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save the template' }));
    expect(screen.getByRole('alert').textContent).toBe('Give the template a name.');
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'monthly' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the template' }));
    expect(screen.getByRole('alert').textContent).toBe('“Monthly” is already a template. Pick another name.');
  });

  it('edits a template in place: renamed, same identity, its task still linked', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Monthly' }));
    expect((screen.getByLabelText('Template name') as HTMLInputElement).value).toBe('Monthly');
    expect(screen.getByRole('list', { name: 'Template tasks' }).children).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Monthly v2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the template' }));
    expect(await screen.findByRole('heading', { name: 'Monthly v2' })).toBeTruthy();
    await waitFor(() => expect(readStoredTemplates()).toHaveLength(1));
    expect(readStoredTemplates()[0]).toMatchObject({ id: 'tpl-1', name: 'Monthly v2', ctaskTemplateIds: ['ctask-1'] });
    expect(readStoredTasks()).toHaveLength(1);
  });

  it('cancels an edit without changing anything', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Monthly' }));
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Something else' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Monthly' })).toBeTruthy();
    expect(readStoredTemplates()[0].name).toBe('Monthly');
  });

  it('duplicates a template', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Monthly' }));
    expect(await screen.findByRole('heading', { name: 'Monthly (copy)' })).toBeTruthy();
    expect(screen.getByText('Copied “Monthly” ✓')).toBeTruthy();
  });

  it('saves a change found in ServiceNow as a template just as it is — picks and tasks, never its writing', async () => {
    render(<Harness />);
    searchFor('Find a change (CHG)', 'deploy');
    fireEvent.click(await screen.findByRole('button', { name: 'Save CHG0012345 as a template' }));
    expect(await screen.findByText('Saved CHG0012345 as the template “ESI monthly deploy”, with 1 task ✓')).toBeTruthy();
    await waitFor(() => expect(readStoredTemplates().some((template) => template.name === 'ESI monthly deploy')).toBe(true));
    const savedTemplate = readStoredTemplates().find((template) => template.name === 'ESI monthly deploy') as CrgTemplate;
    expect(savedTemplate.chgBasicInfo.assignmentGroup).toEqual({ sysId: 'grp-9', displayName: 'Release Team' });
    expect(savedTemplate.chgPlanningContent.implementationPlan).toBe('');
    const savedTask = readStoredTasks().find((task) => savedTemplate.ctaskTemplateIds?.includes(task.id)) as CtaskTemplate;
    expect(savedTask).toMatchObject({ shortDescription: 'Smoke test', description: '', plannedStartDate: '' });
  });

  it('opens a change found in ServiceNow in the editor first, then saves the adjusted template', async () => {
    render(<Harness />);
    searchFor('Find a change (CHG)', 'CHG0012345');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit CHG0012345 before saving' }));
    expect(await screen.findByRole('heading', { name: 'A new template from an existing change' })).toBeTruthy();
    expect((screen.getByLabelText('Template name') as HTMLInputElement).value).toBe('ESI monthly deploy');
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Release from CHG' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the template' }));
    expect(await screen.findByRole('heading', { name: 'Release from CHG' })).toBeTruthy();
  });

  it('says so when ServiceNow has no change with that number', async () => {
    mockSnowFetch.mockImplementation((requestPath: string) => (
      requestPath.includes('sysparm_fields=number') ? Promise.resolve({ result: [FOUND_CHANGE_ROW] }) : Promise.resolve({ result: [] })
    ));
    render(<Harness />);
    searchFor('Find a change (CHG)', 'deploy');
    fireEvent.click(await screen.findByRole('button', { name: 'Save CHG0012345 as a template' }));
    expect((await screen.findByRole('alert')).textContent).toBe('CHG0012345 was not found in ServiceNow.');
  });
});

describe('Your templates — managing saved tasks', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ntbx-ctask-templates', JSON.stringify([SAVED_TASK]));
    mockSnowFetch.mockReset();
    mockSnowFetch.mockImplementation(answerServiceNow);
  });

  it('adds a saved task', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a saved task' }));
    const editor = screen.getByRole('group', { name: 'A new saved task' });
    fireEvent.change(within(editor).getByLabelText('Saved task name'), { target: { value: 'Deploy' } });
    fireEvent.change(within(editor).getByLabelText('Short description'), { target: { value: 'Run the deploy job' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save the task' }));
    expect(await screen.findByText('Saved task “Deploy” ✓')).toBeTruthy();
    await waitFor(() => expect(readStoredTasks().find((task) => task.name === 'Deploy')?.shortDescription).toBe('Run the deploy job'));
  });

  it('edits and duplicates a saved task', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Checkout' }));
    const editor = screen.getByRole('group', { name: 'Edit a saved task' });
    fireEvent.change(within(editor).getByLabelText('Saved task name'), { target: { value: 'Business checkout' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save the task' }));
    expect(await screen.findByRole('heading', { name: 'Business checkout' })).toBeTruthy();
    expect(readStoredTasks()[0]).toMatchObject({ id: 'ctask-1', name: 'Business checkout' });
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Business checkout' }));
    expect(await screen.findByRole('heading', { name: 'Business checkout (copy)' })).toBeTruthy();
  });

  it('saves a CTASK found in ServiceNow as a saved task, without its dates', async () => {
    render(<Harness />);
    searchFor('Find a task (CTASK)', 'smoke');
    fireEvent.click(await screen.findByRole('button', { name: 'Save CTASK0099 as a template' }));
    expect(await screen.findByText('Saved CTASK0099 as the saved task “Smoke test” ✓')).toBeTruthy();
    await waitFor(() => expect(readStoredTasks().find((task) => task.name === 'Smoke test')).toMatchObject({ description: 'Open the page', plannedStartDate: '' }));
  });

  it('opens a CTASK found in ServiceNow in the editor first', async () => {
    render(<Harness />);
    searchFor('Find a task (CTASK)', 'smoke');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit CTASK0099 before saving' }));
    const editor = await screen.findByRole('group', { name: 'A new saved task' });
    expect((within(editor).getByLabelText('Short description') as HTMLInputElement).value).toBe('Smoke test');
  });
});
