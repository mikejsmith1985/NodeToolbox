// ReleaseAccountWizard.test.tsx — Proves the release job is read-only, finds the user's ESI recon releases, lets the
// user tick changes in or out of the account, and offers the account and a Copilot prompt to copy.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installWizardTransports, readSnowTransport, resetWizardTransports, type SnowTransport } from '../transport/wizardTransports.ts';
import { isReadOnlySnowTransport } from '../review/readOnlyTransport.ts';
import { readReleaseAccount, type ReleaseChange } from './releaseAccount.ts';
import ReleaseAccountWizard from './ReleaseAccountWizard.tsx';

vi.mock('./releaseAccount.ts', async (importOriginal) => {
  const actualModule = await importOriginal<typeof import('./releaseAccount.ts')>();
  return { ...actualModule, readReleaseAccount: vi.fn() };
});

const mockedReadReleaseAccount = vi.mocked(readReleaseAccount);
const ORIGINAL_TRANSPORT: SnowTransport = { execute: vi.fn() };

function buildChange(number: string, shortDescription: string): ReleaseChange {
  return {
    number, shortDescription, stateLabel: 'Closed', plannedStart: '2026-10-01', plannedEnd: '', plannedStartValue: '',
    closedAt: '', closeCode: '', configurationItem: '', businessService: '', assignmentGroup: '', description: '',
    justification: '', implementationPlan: '', testPlan: '', closeNotes: '',
  };
}

const ESI_CHANGE = buildChange('CHG1', 'ESI Recon release');
const OTHER_CHANGE = buildChange('CHG2', 'Payroll release');

beforeEach(() => {
  localStorage.clear();
  mockedReadReleaseAccount.mockReset();
  installWizardTransports({ snow: ORIGINAL_TRANSPORT });
});

afterEach(() => { resetWizardTransports(); });

async function findReleases() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Find my releases' })); });
}

describe('ReleaseAccountWizard', () => {
  it('guards ServiceNow as read-only while open and restores the connection on exit', () => {
    const { unmount } = render(<ReleaseAccountWizard onExit={vi.fn()} />);
    expect(isReadOnlySnowTransport(readSnowTransport())).toBe(true);
    unmount();
    expect(readSnowTransport()).toBe(ORIGINAL_TRANSPORT);
  });

  it('starts with ESI recon and remembers the words the user searched with', async () => {
    mockedReadReleaseAccount.mockResolvedValue({ windowStart: new Date(), windowEnd: new Date(), allChanges: [], matchingChanges: [] });
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    const termsField = screen.getByLabelText(/Keep changes that mention/) as HTMLInputElement;
    expect(termsField.value).toBe('ESI recon');

    fireEvent.change(termsField, { target: { value: 'ESI recon, Recon Service' } });
    await findReleases();

    expect(mockedReadReleaseAccount).toHaveBeenCalledWith(['ESI recon', 'Recon Service']);
    expect(localStorage.getItem('snowWizard:releaseTopicTerms')).toBe('ESI recon, Recon Service');
  });

  it('ticks the matching releases into the account and lets the user add another', async () => {
    mockedReadReleaseAccount.mockResolvedValue({ windowStart: new Date(), windowEnd: new Date(), allChanges: [ESI_CHANGE, OTHER_CHANGE], matchingChanges: [ESI_CHANGE] });
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    await findReleases();

    expect(screen.getByText('1 of your 2 changes mention ESI recon')).toBeTruthy();
    const accountField = screen.getByLabelText(/Ready to copy or save/) as HTMLTextAreaElement;
    expect(accountField.value).toContain('CHG1: ESI Recon release');
    expect(accountField.value).not.toContain('CHG2');

    fireEvent.click(within(screen.getByRole('list', { name: 'Other changes' })).getByLabelText('Include CHG2'));
    expect((screen.getByLabelText(/Ready to copy or save/) as HTMLTextAreaElement).value).toContain('CHG2: Payroll release');
    expect((screen.getByLabelText('Copilot prompt') as HTMLTextAreaElement).value).toContain('CHG1: ESI Recon release');
  });

  it('says so in words when ServiceNow cannot be read', async () => {
    mockedReadReleaseAccount.mockRejectedValue(new Error('offline'));
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    await findReleases();
    expect(screen.getByRole('alert').textContent).toContain('Make sure ServiceNow is connected');
  });

  it('goes back home', () => {
    const onExit = vi.fn();
    render(<ReleaseAccountWizard onExit={onExit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to home' }));
    expect(onExit).toHaveBeenCalled();
  });
});
