// CheckPicksStep.test.tsx — Proves "Check your picks" shows each group of picks and opens its screen with a way back.

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { buildEmptyCrgDraft } from '../../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgHook } from '../changeDraft.ts';
import { createChangeWizardSession } from '../changeWizardSession.ts';
import { buildBlankChangeTask } from '../taskCards.ts';
import CheckPicksStep from './CheckPicksStep.tsx';

/** A draft hook holding a change with one environment and its owner picked. */
function buildCrg(): CrgHook {
  const emptyDraft = buildEmptyCrgDraft();
  const state = {
    ...emptyDraft,
    chgBasicInfo: { ...emptyDraft.chgBasicInfo, assignedTo: { sysId: 'user-1', displayName: 'Jane Doe' } },
    relEnvironment: { ...emptyDraft.relEnvironment, isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00' },
  };
  return { state, actions: {} } as unknown as CrgHook;
}

describe('CheckPicksStep', () => {
  it('shows every group of picks with its values', () => {
    render(<CheckPicksStep crg={buildCrg()} session={createChangeWizardSession('create')} updateSession={vi.fn()} goToStep={vi.fn()} choiceOptions={{}} />);
    const aboutGroup = screen.getByRole('region', { name: 'About the change' });
    expect(within(aboutGroup).getByRole('rowheader', { name: 'Owner' }).nextSibling?.textContent).toBe('Jane Doe');
    expect(within(screen.getByRole('region', { name: 'Where and when' })).getByText('2026-10-24 22:00 to 2026-10-25 01:00 (Central time)')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Tasks' })).getByText('Nothing picked yet.')).toBeTruthy();
  });

  it('asks for the release details from Confluence when the change has an Implementation task', () => {
    const crg = buildCrg();
    const implementationTask = { ...buildBlankChangeTask(crg.state), id: 'task-1', shortDescription: 'Deploy', changeTaskType: 'implementation' };
    render(<CheckPicksStep crg={{ ...crg, state: { ...crg.state, changeTasks: [implementationTask] } }} session={createChangeWizardSession('create')} updateSession={vi.fn()} goToStep={vi.fn()} choiceOptions={{}} />);
    expect(screen.getByRole('textbox', { name: 'Paste the release details from Confluence' })).toBeTruthy();
  });

  it('opens a group\'s own screen with a way straight back here', () => {
    const goToStep = vi.fn();
    render(<CheckPicksStep crg={buildCrg()} session={createChangeWizardSession('create')} updateSession={vi.fn()} goToStep={goToStep} choiceOptions={{}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit how it will go' }));
    expect(goToStep).toHaveBeenCalledWith('planning', { shouldReturnHere: true });
  });
});
