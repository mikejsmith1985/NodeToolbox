// ChecksStep.test.tsx — Proves the Risk Check leads the step and owns the writing gaps, a value gap gets one fix button that
// comes back here, and "could not check" needs acknowledging.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ReadinessItem } from '../../../views/SnowHub/guided/changeReadiness.ts';
import { useCrgState } from '../../../views/SnowHub/hooks/useCrgState.ts';
import { createChangeWizardSession, type ChangeWizardSession } from '../changeWizardSession.ts';
import { runReadinessFix } from '../readinessFixes.ts';
import type { CreatedChangeSaver } from '../useCreatedChangeSaver.ts';
import ChecksStep from './ChecksStep.tsx';

vi.mock('../../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../../services/snowApi.ts', () => ({ snowFetch: vi.fn() }));
vi.mock('../readinessFixes.ts', () => ({ runReadinessFix: vi.fn(async () => 'CHG9: set the configuration item on CTASK7.') }));

const BACKOUT_GAP: ReadinessItem = {
  id: 'formulaBackout', label: 'Formula Card 7: Backout', state: 'needsAction', reason: 'Backout Plan is empty.',
  action: { kind: 'openStep', stepId: 'changeText', label: 'Write the Backout Plan', focusField: 'backoutPlan' },
};
const DATES_GAP: ReadinessItem = {
  id: 'ctaskDates', label: 'Task dates', state: 'needsAction', reason: 'Deploy has no dates.',
  action: { kind: 'openStep', stepId: 'ctaskTimeline', label: 'Set the task dates' },
};
const UNCHECKED_PRBS: ReadinessItem = { id: 'prbs', label: 'Problem records', state: 'couldNotCheck', reason: 'Not checked: Could not read.', action: null };
const DONE_OWNER: ReadinessItem = { id: 'owner', label: 'Change owner', state: 'done', reason: 'Owned by Pat.', action: null };

function Harness({ items, session, goToStep, updateSession, saver }: { items: ReadinessItem[] | null; session: ChangeWizardSession; goToStep: () => void; updateSession: () => void; saver?: CreatedChangeSaver }) {
  const crg = useCrgState({ storageKey: 'snowWizard:change:checks-test' });
  return <ChecksStep crg={crg} session={session} updateSession={updateSession} goToStep={goToStep} items={items} saver={saver} />;
}

describe('ChecksStep', () => {
  it('puts Toolbox\'s Risk Check first, and hands writing gaps to it instead of a second AI round', () => {
    const goToStep = vi.fn();
    render(<Harness items={[DONE_OWNER, BACKOUT_GAP]} session={createChangeWizardSession('create')} goToStep={goToStep} updateSession={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '1. 🛡️ Copilot Risk Check (needed)' })).toBeTruthy();
    expect(screen.getByText('Backout Plan is empty.')).toBeTruthy();
    expect(screen.getByText('The Risk Check above rewrites this.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write the Backout Plan' })).toBeNull();
    expect(screen.queryByText(/Fix all with Copilot/)).toBeNull();
    expect(goToStep).not.toHaveBeenCalled();
  });

  it('gives a check that needs a value one button, which comes back here afterwards', () => {
    const goToStep = vi.fn();
    render(<Harness items={[DATES_GAP]} session={createChangeWizardSession('create')} goToStep={goToStep} updateSession={vi.fn()} />);
    expect(screen.queryByRole('heading', { name: '✨ Fix all with Copilot' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Set the task dates' }));
    expect(goToStep).toHaveBeenCalledWith('aiDraft', { shouldReturnHere: true });
  });

  it('asks for acknowledgement when a check could not be made', () => {
    const updateSession = vi.fn();
    render(<Harness items={[UNCHECKED_PRBS]} session={createChangeWizardSession('create')} goToStep={vi.fn()} updateSession={updateSession} />);
    expect(screen.getByText(/The last step stays locked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(updateSession).toHaveBeenCalledWith({ areChecksAcknowledged: true });
  });

  it('says it is checking while the reads run, and offers nothing to acknowledge when all is done', () => {
    const { rerender } = render(<Harness items={null} session={createChangeWizardSession('create')} goToStep={vi.fn()} updateSession={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toBe('Checking your change…');
    rerender(<Harness items={[DONE_OWNER]} session={createChangeWizardSession('create')} goToStep={vi.fn()} updateSession={vi.fn()} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/should pass review/)).toBeTruthy();
  });

  it('runs a one-click fix right here on the change, says what it did, and has the checks read the change again (GH #475)', async () => {
    const goToStep = vi.fn();
    const updateSession = vi.fn();
    const ciGap: ReadinessItem = {
      id: 'ctaskCi', label: 'Task configuration items', state: 'needsAction', reason: 'CTASK7 does not match.',
      action: { kind: 'fixNow', fixId: 'setCtaskConfigItems', label: 'Set it on 1 task', targetCount: 1 },
    };
    const session = { ...createChangeWizardSession('modify'), modify: { changeNumber: 'CHG9', stateLabel: 'New', loadedSnapshot: {}, loadedStepValues: {}, existingTaskNames: [], changeSysId: 'sys-9' } };
    render(<Harness items={[ciGap]} session={session} goToStep={goToStep} updateSession={updateSession} />);
    fireEvent.click(screen.getByRole('button', { name: 'Set it on 1 task' }));
    expect(await screen.findByText('✓ CHG9: set the configuration item on CTASK7.')).toBeTruthy();
    expect(runReadinessFix).toHaveBeenCalledWith('setCtaskConfigItems', [{ changeNumber: 'CHG9', changeSysId: 'sys-9' }]);
    expect(updateSession).toHaveBeenCalledWith({ readinessRefreshCount: 1 });
    expect(goToStep).not.toHaveBeenCalled();
  });

  it('says how evidence and the Director reply get done instead of showing buttons that fix nothing (GH #475)', () => {
    const evidenceGap: ReadinessItem = {
      id: 'testEvidence', label: 'Test evidence', state: 'needsAction', reason: '34 files are attached, but DENP-1479 has no test evidence file.',
      action: { kind: 'openStep', stepId: 'testEvidence', label: 'Attach test evidence' },
    };
    const rcpGap: ReadinessItem = {
      id: 'rcp', label: 'Restricted change period rules', state: 'needsAction', reason: 'Not met: Director approval attached.',
      action: { kind: 'openStep', stepId: 'rcpChecklist', label: 'Open the RCP checklist' },
    };
    const session = { ...createChangeWizardSession('modify'), modify: { changeNumber: 'CHG9', stateLabel: 'New', loadedSnapshot: {}, loadedStepValues: {}, existingTaskNames: [], changeSysId: 'sys-9' } };
    render(<Harness items={[evidenceGap, rcpGap, DATES_GAP]} session={session} goToStep={vi.fn()} updateSession={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Attach test evidence' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the RCP checklist' })).toBeNull();
    expect(screen.getByText(/Handled when you save: the last step sweeps Jira/)).toBeTruthy();
    expect(screen.getByText(/Waiting on the Director's reply\? Save anyway/)).toBeTruthy();
    expect(screen.getByText('1 check needs action. 2 more are handled when you save or when a reply comes back — see the notes below.')).toBeTruthy();
  });

  it('opens with where the change stands, then the Risk Check, then only the checks still open — the rest folded away (Q9)', () => {
    render(<Harness items={[DONE_OWNER, DATES_GAP]} session={createChangeWizardSession('create')} goToStep={vi.fn()} updateSession={vi.fn()} />);
    const summary = screen.getByRole('region', { name: 'Where this change stands' });
    expect(summary.textContent).toContain('1 of 2 checks pass');
    expect(summary.textContent).toContain('Copilot Risk Check: not run yet. It is needed before you can go on.');
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    expect(headings.indexOf('1. 🛡️ Copilot Risk Check (needed)')).toBeLessThan(headings.indexOf('2. Fix what’s left'));
    expect(screen.getByRole('list', { name: 'Checks' }).textContent).toContain('Task dates');
    expect(screen.getByRole('list', { name: 'Checks' }).textContent).not.toContain('Change owner');
    expect(screen.getByText('See the 1 check that pass')).toBeTruthy();
  });

  it('records the Risk Check as run on the change a review was used on', () => {
    const session = { ...createChangeWizardSession('create'), riskCheckedChangeNumbers: ['CHG2'], createdChanges: [{ environmentLabel: 'PRD' as const, changeNumber: 'CHG2' }] };
    render(<Harness items={[DONE_OWNER]} session={session} goToStep={vi.fn()} updateSession={vi.fn()} />);
    expect(screen.getByText('✓ Copilot Risk Check: run on CHG2.')).toBeTruthy();
  });

  it('on a new change, saves hand edits to the writing on one explicit button and says where they went (B3)', () => {
    const saver: CreatedChangeSaver = {
      isActive: true, unsavedChangeNumbers: ['CHG1', 'CHG2'], statusByFix: { writing: { kind: 'saved', changeNumbers: ['CHG3'] } },
      requestSave: vi.fn(), saveMineAnyway: vi.fn(), keepTheirs: vi.fn(),
    };
    const session = { ...createChangeWizardSession('create'), createdChanges: [{ environmentLabel: 'REL' as const, changeNumber: 'CHG1' }] };
    render(<Harness items={[DONE_OWNER]} session={session} goToStep={vi.fn()} updateSession={vi.fn()} saver={saver} />);
    expect(screen.getByText('Edit the writing yourself')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save these edits to CHG1 and CHG2' }));
    expect(saver.requestSave).toHaveBeenCalledWith('writing');
    expect(screen.getByText('✓ Saved to CHG3')).toBeTruthy();
  });

  it('on a modify, keeps the writing for the last step\'s Save', () => {
    const session = { ...createChangeWizardSession('modify'), modify: { changeNumber: 'CHG9', stateLabel: 'New', loadedSnapshot: {}, loadedStepValues: {}, existingTaskNames: [], changeSysId: 'sys-9' } };
    render(<Harness items={[DONE_OWNER]} session={session} goToStep={vi.fn()} updateSession={vi.fn()} />);
    expect(screen.getByText('Edit the writing yourself (saved on the last step)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save these edits/ })).toBeNull();
  });
});
