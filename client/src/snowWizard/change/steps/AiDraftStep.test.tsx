// AiDraftStep.test.tsx — Proves the "Let AI write it" screen offers the prompt, fills in every text of a pasted reply
// through the draft's own setters, and can put each one back.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { CrgHook } from '../changeDraft.ts';
import type { ChangeWizardSession } from '../changeWizardSession.ts';
import AiDraftStep from './AiDraftStep.tsx';
import { copyEveryPromptPart } from '../../shell/promptPartsTestSupport.ts';

const BLANK = { sysId: '', displayName: '' };
const TIMED = { implementationMinutes: '30', validationMinutes: '15', backoutMinutes: '20' };

/** A task card, untimed unless estimates are given. */
function buildTask(taskId: string, shortDescription: string, durationEstimates?: typeof TIMED) {
  return {
    id: taskId, name: '', createdAt: '', shortDescription, description: '', assignmentGroup: BLANK, assignedTo: BLANK,
    plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: '', ...(durationEstimates ? { durationEstimates } : {}),
  };
}

function buildCrg(changeTasks: ReturnType<typeof buildTask>[] = []) {
  const emptyEnvironment = { isEnabled: false, plannedStartDate: '', plannedEndDate: '' };
  const prdEnvironment = changeTasks.length > 0
    ? { isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00', configItem: BLANK } : emptyEnvironment;
  const state = {
    fetchedIssues: [], selectedIssueKeys: new Set<string>(),
    generatedShortDescription: '', generatedDescription: '', generatedJustification: '', generatedRiskImpact: '',
    chgPlanningContent: { implementationPlan: '', backoutPlan: '', testPlan: '' },
    chgPlanningAssessment: { impact: '', systemAvailabilityImplication: '', hasBeenTested: '', impactedPersonsAware: '', hasBeenPerformedPreviously: '', successProbability: '', canBeBackedOut: '' },
    chgBasicInfo: { category: '', changeType: '', isExpedited: false, configItem: { displayName: '' }, assignmentGroup: { displayName: '' }, assignedTo: { displayName: '' } },
    relEnvironment: emptyEnvironment, prdEnvironment, pfixEnvironment: emptyEnvironment, changeTasks,
  };
  const actions = {
    updateGeneratedField: vi.fn(), setChgPlanningContent: vi.fn(), setChgBasicInfo: vi.fn(), setChgPlanningAssessment: vi.fn(), updateChangeTask: vi.fn(),
  };
  return { state, actions } as unknown as CrgHook & { actions: typeof actions };
}

function renderStep(crg: CrgHook) {
  render(<AiDraftStep crg={crg} session={{} as ChangeWizardSession} updateSession={vi.fn()} goToStep={vi.fn()} />);
}

function pasteReply(replyText: string) {
  fireEvent.change(screen.getAllByLabelText(/Paste Copilot/)[0], { target: { value: replyText } });
  fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));
}

describe('AiDraftStep', () => {
  it('shows a prompt that asks for the texts only', async () => {
    renderStep(buildCrg());
    const promptText = await copyEveryPromptPart();
    expect(promptText).not.toContain('PICK ');
    expect(promptText).toContain('IMPLEMENTATION_PLAN:');
  });

  it('fills in every text as soon as the answer is pasted, with no second button (owner, Dec 24)', () => {
    const crg = buildCrg();
    renderStep(crg);
    fireEvent.paste(screen.getAllByLabelText(/Paste Copilot/)[0], { clipboardData: { getData: () => 'SHORT_DESCRIPTION: Portal login fix\nJUSTIFICATION: Customers cannot log in.\nBACKOUT_PLAN: 1. Redeploy' } });

    expect(crg.actions.updateGeneratedField).toHaveBeenCalledWith('shortDescription', 'Portal login fix');
    expect(crg.actions.updateGeneratedField).toHaveBeenCalledWith('justification', 'Customers cannot log in.');
    expect(crg.actions.setChgPlanningContent).toHaveBeenCalledWith({ backoutPlan: '1. Redeploy' });
    expect(crg.actions.setChgBasicInfo).not.toHaveBeenCalled();
    expect(screen.getByText(/✓ Filled in 3 fields/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Fill in/ })).toBeNull();
  });

  it('puts one text back to what the box held before the paste', () => {
    const crg = buildCrg();
    crg.state.generatedJustification = 'My own words';
    renderStep(crg);
    pasteReply('SHORT_DESCRIPTION: Portal login fix\nJUSTIFICATION: Customers cannot log in.');
    fireEvent.click(screen.getByRole('button', { name: 'Put back Justification' }));
    expect(crg.actions.updateGeneratedField).toHaveBeenLastCalledWith('justification', 'My own words');
    expect(screen.getByText(/✓ Filled in 1 field\./)).toBeTruthy();
  });

  it('puts everything back except a text the user has edited since', () => {
    const crg = buildCrg();
    renderStep(crg);
    pasteReply('SHORT_DESCRIPTION: Portal login fix\nDESCRIPTION: Fixes login.');
    crg.state.generatedShortDescription = 'Portal login fix';
    crg.state.generatedDescription = 'Fixes login, edited by hand.';
    crg.actions.updateGeneratedField.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Put everything back' }));
    expect(crg.actions.updateGeneratedField.mock.calls).toEqual([['shortDescription', '']]);
    expect(screen.queryByText(/Filled in/)).toBeNull();
  });

  it('keeps an edit made between the first answer and the follow-up\u2019s', () => {
    const crg = buildCrg();
    renderStep(crg);
    pasteReply('SHORT_DESCRIPTION: Portal login fix');
    crg.state.generatedShortDescription = 'My better title';
    crg.actions.updateGeneratedField.mockClear();
    pasteReply('DESCRIPTION: a\nJUSTIFICATION: b\nRISK_AND_IMPACT: c\nIMPLEMENTATION_PLAN: d\nTEST_PLAN: e\nBACKOUT_PLAN: f');
    expect(crg.actions.updateGeneratedField.mock.calls.map(([fieldKey]) => fieldKey)).toEqual(['description', 'justification', 'riskImpact']);
    expect(screen.getByText(/✓ Filled in 7 fields/)).toBeTruthy();
  });

  it('offers a follow-up for the texts an AI Mode reply left out, and reads its answer with the first reply (GH #499)', () => {
    const crg = buildCrg();
    renderStep(crg);
    pasteReply('Here are the fields.\n\nShort Description\nPortal login fix\n\nIf you want, I can refine these.');

    const followUpText = (screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value;
    expect(followUpText).toContain('DESCRIPTION, JUSTIFICATION, RISK_AND_IMPACT, IMPLEMENTATION_PLAN, TEST_PLAN, BACKOUT_PLAN');

    pasteReply('DESCRIPTION: a\nJUSTIFICATION: b\nRISK_AND_IMPACT: c\nIMPLEMENTATION_PLAN: d\nTEST_PLAN: e\nBACKOUT_PLAN: f');
    expect(screen.queryByLabelText('Follow-up for the same Copilot chat')).toBeNull();
    expect(crg.actions.updateGeneratedField).toHaveBeenCalledWith('shortDescription', 'Portal login fix');
  });

  it('says plainly when the paste is not the reply, and fills nothing', () => {
    const crg = buildCrg();
    renderStep(crg);
    pasteReply('hello');
    expect(screen.getByText(/does not look like the Copilot draft/)).toBeTruthy();
    expect(crg.actions.updateGeneratedField).not.toHaveBeenCalled();
  });

  it('times the tasks from the same reply and puts the timings on the cards', async () => {
    const crg = buildCrg([buildTask('c1', 'Deploy')]);
    renderStep(crg);
    expect(await copyEveryPromptPart()).toContain('T1 — Deploy | ___');
    expect(within(screen.getByRole('region', { name: 'When does each task run?' })).getByText(/also times every task/)).toBeTruthy();

    pasteReply('SHORT_DESCRIPTION: Portal login fix\nBACKOUT_PLAN: 1. Redeploy\n\nTIMELINE:\nT1 — Deploy | 30 | 15 | 20 | in order | deploy');
    expect(crg.actions.updateChangeTask).toHaveBeenCalledWith('c1', expect.objectContaining({ durationEstimates: TIMED }));
    expect(screen.getByText(/Every task is timed \(1\)/)).toBeTruthy();
    expect(crg.actions.setChgPlanningContent).toHaveBeenCalledWith(expect.objectContaining({ backoutPlan: '1. Redeploy' }));
  });

  it('shows when each timed task runs, and offers a short round for a task added after the timings', () => {
    renderStep(buildCrg([buildTask('c1', 'Deploy', TIMED), buildTask('c2', 'Smoke test')]));
    const scheduleSection = screen.getByRole('region', { name: 'When does each task run?' });
    expect(within(scheduleSection).getByRole('table', { name: 'PRD task timeline' })).toBeTruthy();
    expect(within(scheduleSection).getByRole('combobox', { name: 'How “Deploy” runs' })).toBeTruthy();
    expect(within(scheduleSection).getByText('Smoke test has no timing yet. Use “Time just the new tasks” below.')).toBeTruthy();
    expect(within(scheduleSection).getByRole('heading', { name: '⏱️ Time just the new tasks' })).toBeTruthy();
  });

  it('shows no schedule for a change with no tasks', () => {
    renderStep(buildCrg());
    expect(screen.queryByRole('region', { name: 'When does each task run?' })).toBeNull();
  });
});
