// WizardHome.test.tsx — Proves Home offers the seven jobs in two groups, holds them until both systems are connected, then opens them.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createChangeWizardSession, useChangeWizardSessionStore } from '../change/changeWizardSession.ts';
import WizardHome from './WizardHome.tsx';
import { useWizardJobStore } from './wizardJobStore.ts';

describe('WizardHome', () => {
  it('offers the seven jobs in two groups, held until both systems are connected', () => {
    render(<WizardHome isReady={false} onOpenSettings={vi.fn()} onChooseJob={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'ServiceNow changes' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Jira and reports' })).toBeTruthy();
    expect(screen.getByText('Create a new change')).toBeTruthy();
    expect(screen.getByText('Start from a template')).toBeTruthy();
    expect(screen.getByText('Fix a change in ServiceNow')).toBeTruthy();
    expect(screen.getByText('Turn a problem into Jira work')).toBeTruthy();
    expect(screen.getByText('Review a change')).toBeTruthy();
    expect(screen.getByText('Write up my releases')).toBeTruthy();
    expect(screen.getByText('Write release notes')).toBeTruthy();
    expect(screen.getAllByText('Connect ServiceNow and Jira first').length).toBe(7);
    expect(screen.getAllByRole('button').filter((button) => (button as HTMLButtonElement).disabled).length).toBe(7);
  });

  it('opens the chosen job once both systems are connected', () => {
    const onChooseJob = vi.fn();
    render(<WizardHome isReady onOpenSettings={vi.fn()} onChooseJob={onChooseJob} />);
    fireEvent.click(screen.getByRole('button', { name: /Create a new change/ }));
    fireEvent.click(screen.getByRole('button', { name: /Start from a template/ }));
    fireEvent.click(screen.getByRole('button', { name: /Fix a change in ServiceNow/ }));
    fireEvent.click(screen.getByRole('button', { name: /Turn a problem into Jira work/ }));
    fireEvent.click(screen.getByRole('button', { name: /Review a change/ }));
    fireEvent.click(screen.getByRole('button', { name: /Write up my releases/ }));
    fireEvent.click(screen.getByRole('button', { name: /Write release notes/ }));
    expect(onChooseJob.mock.calls).toEqual([
      ['change', 'create'], ['change', 'templates'], ['change', 'modify'], ['prb', undefined], ['review', undefined], ['releases', undefined], ['releaseNotes', undefined],
    ]);
  });

  it('tells which change tile picks up a job already started', () => {
    const startedTwoMinutesAgo = Date.now() - 2 * 60_000;
    useWizardJobStore.setState({ jobs: { modifyChange: { jobId: 'job-2', kind: 'modifyChange', stepId: 'whichChange', status: 'inProgress', updatedAt: startedTwoMinutesAgo, payloadKey: 'k' } } });
    render(<WizardHome isReady onOpenSettings={vi.fn()} onChooseJob={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Fix a change in ServiceNow/ }).textContent).toContain('Picks up the one you started 2 minutes ago.');
    expect(screen.getByRole('button', { name: /Create a new change/ }).textContent).not.toContain('Picks up');
    useWizardJobStore.setState({ jobs: {} });
  });

  it('opens Settings', () => {
    const onOpenSettings = vi.fn();
    render(<WizardHome isReady onOpenSettings={onOpenSettings} onChooseJob={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('reminds the user of changes in ServiceNow that are not finished yet, and opens them in one click', () => {
    useWizardJobStore.setState({ jobs: { newChange: { jobId: 'job-1', kind: 'newChange', stepId: 'aiDraft', status: 'inProgress', updatedAt: Date.now(), payloadKey: 'k' } } });
    useChangeWizardSessionStore.setState({ sessions: { 'job-1': { ...createChangeWizardSession('create'), createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }, { environmentLabel: 'PRD', changeNumber: 'CHG2' }] } } });
    const onChooseJob = vi.fn();
    const { unmount } = render(<WizardHome isReady onOpenSettings={vi.fn()} onChooseJob={onChooseJob} />);
    expect(screen.getByRole('note').textContent).toContain('CHG1 and CHG2 are in ServiceNow but not finished yet.');
    fireEvent.click(screen.getByRole('button', { name: 'Finish them' }));
    expect(onChooseJob).toHaveBeenCalledWith('change', 'create');
    unmount();
    useChangeWizardSessionStore.setState({ sessions: { 'job-1': { ...createChangeWizardSession('create'), hasSavedChanges: true, createdChanges: [{ environmentLabel: 'REL', changeNumber: 'CHG1' }] } } });
    render(<WizardHome isReady onOpenSettings={vi.fn()} onChooseJob={vi.fn()} />);
    expect(screen.queryByRole('note')).toBeNull();
    useWizardJobStore.setState({ jobs: {} });
  });
});
