// ChangeWizard.test.tsx — Proves the new-change job end to end on its key screens: the tasks are the user's own cards,
// each on every change in use until unticked, a failing check gives one reason and one fix that returns to the right step, "could not check" holds the job until
// acknowledged, and the AI step is shown to everyone and can be skipped.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useWizardJobStore } from '../shell/wizardJobStore.ts';
import ChangeWizard from './ChangeWizard.tsx';
import { buildChangeStorageKey, createChangeWizardSession, useChangeWizardSessionStore } from './changeWizardSession.ts';
import { listChangeWizardStepIds, type ChangeWizardStepId } from './changeWizardSteps.ts';

vi.mock('../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: vi.fn(async () => ({ result: [] })) }));
vi.mock('../../views/SnowHub/problems/changeProblems.ts', () => ({ scanIssuesForProblems: vi.fn(async () => []) }));

const JOB_ID = 'job-new-1';
const PERSON = { sysId: 'usr-1', displayName: 'Pat Owner' };
const BLANK_PERSON = { sysId: '', displayName: '' };

/** A draft with every step's values written, REL and PRD windows, and Business Checkout staged. */
function buildSavedDraft(backoutPlan: string, implementationMinutes = '20', ownerName = PERSON.displayName) {
  const window = (day: string) => ({ plannedStartDate: `2026-11-0${day}T19:00`, plannedEndDate: `2026-11-0${day}T21:00` });
  return {
    fetchedIssues: [{ id: 'ABC-1', key: 'ABC-1', fields: { summary: 'Login' } }],
    selectedIssueKeys: ['ABC-1'],
    generatedShortDescription: 'Payments 1.2', generatedDescription: 'What changes', generatedJustification: 'Why now', generatedRiskImpact: 'Low',
    chgBasicInfo: {
      category: 'software', changeType: 'normal', environment: '', requestedBy: PERSON, configItem: { sysId: 'ci-1', displayName: 'Payments API' },
      assignmentGroup: { sysId: 'grp-1', displayName: 'Payments' }, assignedTo: { ...PERSON, displayName: ownerName }, changeManager: BLANK_PERSON, tester: BLANK_PERSON,
      serviceManager: BLANK_PERSON, isExpedited: false,
    },
    chgPlanningContent: { implementationPlan: '1. Deploy', backoutPlan, testPlan: '1. Smoke test' },
    relEnvironment: window('1'), prdEnvironment: window('2'),
    changeTasks: [{
      id: 'task-1', name: 'Business Checkout', createdAt: '', shortDescription: 'Business Checkout', description: '', assignmentGroup: PERSON,
      assignedTo: PERSON, plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: 'review',
      durationEstimates: { implementationMinutes, validationMinutes: '10', backoutMinutes: '5' },
    }],
  };
}

/** Puts a job waiting on `stepId`, with every earlier step passed, then opens the wizard and continues it. */
function openJobAt(stepId: ChangeWizardStepId, backoutPlan = '1. Roll back', implementationMinutes = '20', ownerName = PERSON.displayName) {
  const stepIds = listChangeWizardStepIds('create');
  localStorage.setItem(buildChangeStorageKey(JOB_ID), JSON.stringify(buildSavedDraft(backoutPlan, implementationMinutes, ownerName)));
  useWizardJobStore.setState({ jobs: { newChange: { jobId: JOB_ID, kind: 'newChange', stepId, status: 'inProgress', updatedAt: Date.now(), payloadKey: 'draft' } } });
  // Past "Create in ServiceNow", the job's REL and PRD changes already exist.
  const isPastCreate = stepIds.indexOf(stepId) > stepIds.indexOf('createChanges');
  const createdChanges = isPastCreate ? [{ environmentLabel: 'REL' as const, changeNumber: 'CHG1' }, { environmentLabel: 'PRD' as const, changeNumber: 'CHG2' }] : [];
  useChangeWizardSessionStore.setState({ sessions: { [JOB_ID]: {
    ...createChangeWizardSession('create'), currentStepId: stepId, reviewedStepIds: stepIds.slice(0, stepIds.indexOf(stepId)), enabledEnvironments: ['REL', 'PRD'],
    createdChanges, createdTasks: isPastCreate ? { CHG1: [{ sysId: 't1', number: 'CTASK1', shortDescription: 'Business Checkout' }], CHG2: [] } : undefined,
    // Past the checks, they were passed (acknowledged), so the job resumes where it was left.
    areChecksAcknowledged: stepIds.indexOf(stepId) > stepIds.indexOf('checks'),
    riskCheckedChangeNumbers: stepIds.indexOf(stepId) > stepIds.indexOf('checks') ? ['CHG2'] : [],
  } } });
  render(<ChangeWizard onExit={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^Create a new change/ }));
}

/** The primary button of the guided frame. */
function readNextButton(): HTMLButtonElement {
  // The frame's Next is the last primary button: steps (and Toolbox's Risk Check) have primary buttons of their own above it.
  return screen.getAllByRole('button').filter((button) => button.className.includes('primaryButton') && button.closest('section')).at(-1) as HTMLButtonElement;
}

describe('ChangeWizard — new change', () => {
  beforeEach(() => {
    localStorage.clear();
    // The restricted change period switch is off here, so Production paperwork is not part of these screens.
    localStorage.setItem('tbxRcpRulesEnabled', 'false');
  });

  it('starts with the choice of a new change or an existing one', () => {
    useWizardJobStore.setState({ jobs: {} });
    render(<ChangeWizard onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Create a new change/ }));
    expect(screen.getByRole('heading', { name: 'Step 1 of 10 — What\'s in this change?' })).toBeTruthy();
    expect(screen.getByText('Reuse a template or an old change (optional)')).toBeTruthy();
    // Templates are opened on step 1 and saved on the last step — never from the page header.
    expect(screen.queryByRole('button', { name: /Save as template|Manage templates/ })).toBeNull();
  });

  it('shows the user’s own task as a card, on every change in use until the user unticks one', async () => {
    openJobAt('tasks');
    expect(screen.getByRole('heading', { name: 'Step 5 of 10 — Build the tasks' })).toBeTruthy();
    // A finished card starts folded to one line; Edit opens it.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Business Checkout' }));
    expect(((await screen.findByLabelText('Business Checkout on PRD')) as HTMLInputElement).checked).toBe(true);
    const relTick = screen.getByLabelText('Business Checkout on REL') as HTMLInputElement;
    expect(relTick.checked).toBe(true);
    fireEvent.click(relTick);
    expect((screen.getByLabelText('Business Checkout on REL') as HTMLInputElement).checked).toBe(false);
    expect(document.body.textContent).not.toMatch(/by ServiceNow|ServiceNow adds/);
  });

  it('runs Copilot (Toolbox\u2019s prompt) for everyone, no unlock, before the change is created', async () => {
    openJobAt('aiDraft');
    expect(screen.getByRole('heading', { name: 'Step 6 of 10 — Copilot writes it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Copy part 1 of \d+$/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/passphrase|unlock/i);
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: 'Step 7 of 10 — Create in ServiceNow' })).toBeTruthy();
  });

  it('says a pasted answer still has to be filled in, points to the button, and fills every box (GH #544)', () => {
    openJobAt('aiDraft', '');
    expect(screen.getByText(/Still needed: the backout plan/)).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText(/Paste Copilot/)[0], { target: { value: 'IMPLEMENTATION_PLAN: 1. Deploy it\nBACKOUT_PLAN: 1. Put it back' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));
    expect(screen.queryByText(/Still needed/)).toBeNull();
    expect(screen.getByText(/Press the “Fill in” button above/)).toBeTruthy();
    const fillButton = screen.getByRole('button', { name: 'Fill in 2 fields' });
    fireEvent.click(screen.getByRole('button', { name: 'Show me' }));
    expect(document.activeElement).toBe(fillButton);
    fireEvent.click(fillButton);
    expect((screen.getByLabelText('Backout Plan') as HTMLTextAreaElement).value).toBe('1. Put it back');
    expect(readNextButton().disabled).toBe(false);
  });

  it('puts Toolbox\u2019s Risk Check on the real ticket first on the final checks, and gives writing gaps to it', async () => {
    openJobAt('checks', '[CONFIRM: who decides] Roll back');
    expect(screen.getByRole('heading', { name: 'Step 8 of 10 — Risk check & final checks' })).toBeTruthy();
    const checksList = await screen.findByRole('list', { name: 'Checks' });
    expect(screen.getByRole('heading', { name: '1. 🛡️ Copilot Risk Check (needed)' })).toBeTruthy();
    expect(within(checksList).getByText(/Backout Plan still has facts marked to confirm/)).toBeTruthy();
    expect(within(checksList).getAllByText('The Risk Check above rewrites this.').length).toBeGreaterThan(0);
    expect(readNextButton().disabled).toBe(true);
  });

  it('needs the Copilot Risk Check before Next, even with the other checks acknowledged (owner, Dec 12)', async () => {
    openJobAt('checks');
    await screen.findByRole('region', { name: 'Where this change stands' });
    expect(screen.getByText('○ Copilot Risk Check: not run yet. It is needed before you can go on.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '1. 🛡️ Copilot Risk Check (needed)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '2. Fix what’s left' })).toBeTruthy();
    const acknowledgement = screen.queryByText(/I understand these are not all done/);
    if (acknowledgement) fireEvent.click(within(acknowledgement.closest('label') as HTMLElement).getByRole('checkbox'));
    expect(readNextButton().disabled).toBe(true);
    expect(screen.getByText('Run the Copilot Risk Check first.')).toBeTruthy();
    // Once a review is used on one of the job's changes, the step lets the user go on — and a reload keeps that.
    act(() => useChangeWizardSessionStore.getState().updateSession(JOB_ID, { riskCheckedChangeNumbers: ['CHG2'], areChecksAcknowledged: true }));
    expect(screen.getByText('✓ Copilot Risk Check: run on CHG2.')).toBeTruthy();
    expect(readNextButton().disabled).toBe(false);
  });

  it('passes Production paperwork by when it is not needed: Next from the checks goes to the last step', async () => {
    openJobAt('checks');
    act(() => useChangeWizardSessionStore.getState().updateSession(JOB_ID, { riskCheckedChangeNumbers: ['CHG2'], areChecksAcknowledged: true }));
    await waitFor(() => expect(readNextButton().disabled).toBe(false));
    expect(within(screen.getByRole('list', { name: '④ Check & finish' })).getByText('Not needed')).toBeTruthy();
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: /— All done$/ })).toBeTruthy();
  });

  it('brings the user straight back to the checks from a value fix, without stepping through finished steps (GH #468)', async () => {
    // The change's owner shows no name on the record: the owner is chosen on "Tell us about the change".
    openJobAt('checks', undefined, undefined, '');
    fireEvent.click(await screen.findByRole('button', { name: 'Choose an owner' }));
    expect(screen.getByRole('heading', { name: /Tell us about the change/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to “Risk check & final checks”' }));
    expect(screen.getByRole('heading', { name: /Risk check & final checks/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Back to “/ })).toBeNull();
  });

  it('lets the user past the tasks with no timings yet, and holds “Copilot writes it” until every task is timed', () => {
    openJobAt('tasks', undefined, '');
    expect(readNextButton().disabled).toBe(false);
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: 'Step 6 of 10 — Copilot writes it' })).toBeTruthy();
    expect(readNextButton().disabled).toBe(true);
    expect(document.body.textContent).toContain('a timing for Business Checkout');
  });

  it('times the tasks on “Copilot writes it”, and holds Next there while they run past the window', async () => {
    // A task too long for its window: the tasks step lets the user on, and the timeline is fixed where tasks are timed.
    openJobAt('aiDraft', undefined, '600');
    expect(screen.getByRole('heading', { name: 'Step 6 of 10 — Copilot writes it' })).toBeTruthy();
    const scheduleSection = screen.getByRole('region', { name: 'When does each task run?' });
    expect(within(scheduleSection).getByRole('table', { name: 'PRD task timeline' })).toBeTruthy();
    expect(within(scheduleSection).getAllByText(/past the window's end/).length).toBeGreaterThan(0);
    expect(readNextButton().disabled).toBe(true);
  });

  it('creates the changes, their tasks and the evidence zip from its own step, after Copilot', () => {
    openJobAt('createChanges');
    expect(screen.getByRole('heading', { name: 'Step 7 of 10 — Create in ServiceNow' })).toBeTruthy();
    expect(screen.getByText('REL change')).toBeTruthy();
    expect(screen.getByText(/This makes 2 changes and 2 tasks in ServiceNow, each with the test-evidence zip/)).toBeTruthy();
    expect(readNextButton().textContent).toBe('Yes, create 2 changes and 2 tasks');
  });

  it('starts over from any step: asks once, clears the job and its draft, and shows the first screen', () => {
    openJobAt('checks');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText(/CHG1 and CHG2 stay in ServiceNow/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, start over' }));
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeTruthy();
    expect(useWizardJobStore.getState().jobs.newChange).toBeUndefined();
    expect(useChangeWizardSessionStore.getState().sessions[JOB_ID]).toBeUndefined();
    expect(localStorage.getItem(buildChangeStorageKey(JOB_ID))).toBeNull();
  });

  it('picks up the change already under way and says so, with Start over for a fresh one', () => {
    openJobAt('details');
    expect(screen.getByRole('status').textContent).toMatch(/Picking up where you left off \(0 minutes ago\)/);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/Picking up where you left off/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Start over' })).toBeTruthy();
  });

  it('never asks the user about problem records — ServiceNow links them itself (GH #475)', async () => {
    openJobAt('checks');
    const checksList = await screen.findByRole('list', { name: 'Checks' });
    expect(within(checksList).queryByText('Problem records')).toBeNull();
  });
});

describe('ChangeWizard — templates', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tbxRcpRulesEnabled', 'false');
    useWizardJobStore.setState({ jobs: {} });
  });

  it('copies the picks from a change raised before on step 1, leaving its writing out', async () => {
    const { snowFetch } = await import('../../services/snowApi.ts');
    const oldChange = { result: [{ sys_id: { value: 'chg-sys', display_value: 'chg-sys' }, short_description: { value: 'Payments 1.1', display_value: 'Payments 1.1' }, category: { value: 'software', display_value: 'Software' } }] };
    vi.mocked(snowFetch).mockImplementation(async (path: string) => (path.includes('table/change_request') ? oldChange : { result: [] }) as never);
    render(<ChangeWizard onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Create a new change/ }));
    fireEvent.change(screen.getByLabelText('Or copy the picks from a change you raised before'), { target: { value: 'chg0001234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy its picks' }));
    expect(await screen.findByText(/^✓ Copied the picks from CHG0001234 — its writing and dates are left out/)).toBeTruthy();
    vi.mocked(snowFetch).mockImplementation(async () => ({ result: [] }) as never);
  });

  it('opens template management from the first screen and comes back', () => {
    render(<ChangeWizard onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Start from a template/ }));
    expect(screen.getByRole('heading', { name: 'Your templates' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeTruthy();
  });

  it('saves the picks as a template on the last step — never the writing — and confirms it from storage', async () => {
    openJobAt('finish');
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    fireEvent.change(screen.getByLabelText('Name the new template'), { target: { value: 'Payments release' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new template' }));
    expect(await screen.findByText(/^✓ Saved new template “Payments release”/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update template “Payments release”' })).toBeTruthy();
    const savedTemplates = JSON.parse(localStorage.getItem('ntbx-crg-templates') ?? '[]') as Array<{ name: string; ctaskTemplateIds: string[]; chgPlanningContent: Record<string, string> }>;
    expect(savedTemplates.map((template) => template.name)).toEqual(['Payments release']);
    expect(savedTemplates[0].ctaskTemplateIds).toHaveLength(1);
    expect(savedTemplates[0].chgPlanningContent).toEqual({ implementationPlan: '', backoutPlan: '', testPlan: '' });
  });

  it('opens a saved template in a new change with its picks only — the change keeps its own writing', async () => {
    localStorage.setItem('ntbx-crg-templates', JSON.stringify([{
      id: 'tpl-1', name: 'Monthly', createdAt: '', chgBasicInfo: buildSavedDraft('').chgBasicInfo, chgPlanningAssessment: {},
      chgPlanningContent: { implementationPlan: 'OLD plan', backoutPlan: 'OLD backout', testPlan: 'OLD test' }, ctaskTemplateIds: [],
    }]));
    render(<ChangeWizard onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Start from a template/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open it in a new change' }));
    expect(screen.getByText(/Filled in from your template “Monthly”/)).toBeTruthy();
    expect(screen.queryByText('OLD plan')).toBeNull();
  });
});

describe('ChangeWizard — the template express lane (B2)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tbxRcpRulesEnabled', 'false');
  });

  /** A job opened from a template: details, answers and a timed task filled in, no title or writing yet. */
  function openTemplateJob() {
    const savedDraft = buildSavedDraft('');
    const answers = { impact: '3', hasBeenTested: 'yes', canBeBackedOut: 'yes', successProbability: 'high' };
    localStorage.setItem(buildChangeStorageKey(JOB_ID), JSON.stringify({
      ...savedDraft, generatedShortDescription: '', generatedDescription: '', chgPlanningAssessment: answers,
      chgPlanningContent: { implementationPlan: '', backoutPlan: '', testPlan: '' },
    }));
    useWizardJobStore.setState({ jobs: { newChange: { jobId: JOB_ID, kind: 'newChange', stepId: 'scope', status: 'inProgress', updatedAt: Date.now(), payloadKey: 'draft' } } });
    useChangeWizardSessionStore.setState({ sessions: { [JOB_ID]: {
      ...createChangeWizardSession('create'), currentStepId: 'scope', enabledEnvironments: ['REL', 'PRD'], linkedTemplate: { id: 'tpl-1', name: 'Monthly' },
    } } });
    render(<ChangeWizard onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Create a new change/ }));
  }

  it('asks only for the issues and the windows, then shows every pick on one screen before Copilot writes it', async () => {
    openTemplateJob();
    expect(screen.getByRole('heading', { name: /— What's in this change\?$/ })).toBeTruthy();
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: /— Where and when\?$/ })).toBeTruthy();
    const pickStage = screen.getByRole('list', { name: '① Pick' });
    expect(within(pickStage).getByText('Tell us about the change').closest('li')?.textContent).toMatch(/Done/);
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: /— Check your picks$/ })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'About the change' })).getByText('Pat Owner', { selector: 'td' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Tasks' })).getByRole('rowheader', { name: 'Business Checkout' })).toBeTruthy();
    fireEvent.click(readNextButton());
    expect(await screen.findByRole('heading', { name: /— Copilot writes it$/ })).toBeTruthy();
  });

  it('opens a group\u2019s own screen from Edit, and Next goes straight back to the picks', () => {
    openTemplateJob();
    fireEvent.click(readNextButton());
    fireEvent.click(readNextButton());
    fireEvent.click(screen.getByRole('button', { name: 'Edit how it will go' }));
    expect(screen.getByRole('heading', { name: /— How will it go\?$/ })).toBeTruthy();
    expect(readNextButton().textContent).toBe('Back to “Check your picks”');
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: /— Check your picks$/ })).toBeTruthy();
  });

  it('walks every step as before for a change started blank', () => {
    openTemplateJob();
    act(() => useChangeWizardSessionStore.getState().updateSession(JOB_ID, { linkedTemplate: null }));
    fireEvent.click(readNextButton());
    expect(screen.getByRole('heading', { name: /— Tell us about the change$/ })).toBeTruthy();
  });
});

describe('ChangeWizard — inside SNow Hub (no home screen)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('tbxRcpRulesEnabled', 'false');
  });

  it('offers no way home, and "Save and leave" returns to its own first screen with the job kept', () => {
    useWizardJobStore.setState({ jobs: {} });
    render(<ChangeWizard />);
    expect(screen.queryByRole('button', { name: 'Back to home' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Create a new change/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and leave' }));
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeTruthy();
    expect(useWizardJobStore.getState().jobs.newChange?.status).toBe('inProgress');
  });
});

