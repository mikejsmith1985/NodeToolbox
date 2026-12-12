// CreateResultStep.test.tsx — Proves a new change's last step is an "All done" summary (links, evidence, template) that
// offers a save only when something truly is unsaved, and that a modify keeps its save with its conflict check.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { CrgDraftState, CrgHook } from '../changeDraft.ts';
import { createChangeWizardSession, type ChangeWizardSession } from '../changeWizardSession.ts';
import type { CreatedChangeSaver } from '../useCreatedChangeSaver.ts';
import type { FinishRunner } from '../useFinishRunner.ts';
import { useTemplateLibrary } from '../useTemplateLibrary.ts';
import { runEvidenceSweep } from '../evidenceSweep.ts';
import CreateResultStep, { type CreateResultStepProps } from './CreateResultStep.tsx';

vi.mock('../evidenceSweep.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../evidenceSweep.ts')>()),
  runEvidenceSweep: vi.fn(),
}));

const CRG = {
  state: { relEnvironment: { isEnabled: true }, prdEnvironment: { isEnabled: true }, pfixEnvironment: { isEnabled: false }, changeTasks: [], selectedIssueKeys: new Set(['ABC-1']) } as unknown as CrgDraftState,
} as CrgHook;
const TASK_NAMES = { REL: ['Deploy'], PRD: ['Deploy', 'Business Checkout'] };

function buildRunner(overrides: Partial<FinishRunner> = {}): FinishRunner {
  return { phase: { kind: 'idle' }, startCreate: vi.fn(), retryMissing: vi.fn(), startSave: vi.fn(), confirmSave: vi.fn(), cancelSave: vi.fn(), retryEvidence: vi.fn(), ...overrides };
}

/** The step with one template library, as the change job hands it over. */
function Harness(props: Omit<CreateResultStepProps, 'library'>) {
  return <CreateResultStep {...props} library={useTemplateLibrary()} />;
}

function buildSaver(unsavedChangeNumbers: string[] = []): CreatedChangeSaver {
  return { isActive: true, unsavedChangeNumbers, statusByFix: {}, requestSave: vi.fn(), saveMineAnyway: vi.fn(), keepTheirs: vi.fn() };
}

function renderStep(session: ChangeWizardSession, runner: FinishRunner, saver: CreatedChangeSaver = buildSaver()) {
  render(<Harness crg={CRG} session={session} updateSession={vi.fn()} goToStep={vi.fn()} runner={runner} taskNamesByEnvironment={TASK_NAMES} editedStepIds={['planning']} evidenceFileCount={1} saver={saver} />);
}

describe('CreateResultStep', () => {
  it('is a summary when everything is saved: each change with its link, tasks, evidence and notes — no save button', () => {
    const session: ChangeWizardSession = {
      ...createChangeWizardSession('create'),
      createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }], taskNamesByEnvironment: { REL: ['Smoke test'] },
      outcomeNotes: ['PRB1 linked to CHG1'], evidenceResults: { CHG1: 'attached' },
    };
    renderStep(session, buildRunner());
    expect(screen.getByText('All done. Everything below is in ServiceNow.')).toBeTruthy();
    expect((screen.getByRole('link', { name: 'CHG1' }) as HTMLAnchorElement).href).toContain('number%3DCHG1');
    expect(screen.getByText(/^Test evidence: attached as Test-Evidence_CHG/)).toBeTruthy();
    expect(screen.getByText('Tasks: Smoke test')).toBeTruthy();
    expect(screen.getByText('• PRB1 linked to CHG1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save to ServiceNow/ })).toBeNull();
  });

  it('offers one save only when something truly is unsaved, through the same saver as every fix', () => {
    const saver = buildSaver(['CHG2']);
    const session: ChangeWizardSession = { ...createChangeWizardSession('create'), createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }, { environmentLabel: 'PRD', changeNumber: 'CHG2' }], evidenceResults: { CHG1: 'attached', CHG2: 'attached' } };
    renderStep(session, buildRunner(), saver);
    expect(screen.queryByText(/^All done/)).toBeNull();
    expect(screen.getByText('Some of your edits are not in ServiceNow yet: CHG2.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save to ServiceNow now' }));
    expect(saver.requestSave).toHaveBeenCalledWith('leftover');
  });

  it('shows both values when ServiceNow changed the change since it was loaded', () => {
    const runner = buildRunner({ phase: { kind: 'conflicts', conflicts: [{ fieldLabel: 'Backout plan', stepId: 'planning', loadedValue: 'Old', serviceNowValue: 'Theirs', isEditedHere: true }] } });
    const session = { ...createChangeWizardSession('modify'), modify: { changeNumber: 'CHG9', stateLabel: 'New', loadedSnapshot: {}, loadedStepValues: {}, existingTaskNames: [] } };
    renderStep(session, runner);
    expect(screen.getByText('Old')).toBeTruthy();
    expect(screen.getByText('Theirs')).toBeTruthy();
    expect(screen.getByText('Steps you changed: How will it go?.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save mine anyway' }));
    expect(runner.confirmSave).toHaveBeenCalled();
  });

  it('suggests saving it as a template for next time', () => {
    const session: ChangeWizardSession = { ...createChangeWizardSession('create'), createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }, { environmentLabel: 'PRD', changeNumber: 'CHG2' }] };
    renderStep(session, buildRunner({ phase: { kind: 'done' } }));
    expect(screen.getByText(/Save its picks as a template below/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Save the picks as a template (optional)' })).toBeTruthy();
  });

  it('when everything saved but the evidence, offers one button that sweeps Jira and attaches it', async () => {
    const runner = buildRunner({ phase: { kind: 'done' } });
    const session: ChangeWizardSession = {
      ...createChangeWizardSession('create'), hasSavedChanges: true,
      createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }, { environmentLabel: 'PRD', changeNumber: 'CHG2' }],
      evidenceResults: { CHG1: 'attached', CHG2: 'HTTP 413' },
    };
    renderStep(session, runner);
    expect(screen.queryByText(/All done/)).toBeNull();
    expect(screen.getByText('Everything is in ServiceNow except the test evidence. Add it below.')).toBeTruthy();
    expect(screen.getByText('Test evidence is not on CHG2 yet.')).toBeTruthy();
    expect(screen.queryByLabelText(/Files from this computer/)).toBeNull();
    vi.mocked(runEvidenceSweep).mockResolvedValue({
      startingIssueKeys: ['ABC-1'], sweptIssueKeys: ['ABC-1'], foundFiles: [], leftOutForSize: [], wereLinksSkipped: false,
      zippedFileCount: 1, archiveByteSize: 10, results: { CHG2: 'attached' }, attachedFileNames: { CHG2: 'Test-Evidence_CHG2.zip' }, problems: [],
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sweep Jira and attach the test evidence' })); });
    expect(runEvidenceSweep).toHaveBeenCalledWith(['ABC-1'], ['CHG2'], expect.any(Function));
    expect(screen.getByText('✅ Attached Test-Evidence_CHG2.zip to CHG2 — ServiceNow confirmed it.')).toBeTruthy();
  });

  it('offers no evidence card once every change has its evidence', () => {
    const session: ChangeWizardSession = {
      ...createChangeWizardSession('create'), hasSavedChanges: true,
      createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }], evidenceResults: { CHG1: 'attached' },
    };
    renderStep(session, buildRunner({ phase: { kind: 'done' } }));
    expect(screen.getByText(/All done/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Attach the test evidence' })).toBeNull();
  });
});
