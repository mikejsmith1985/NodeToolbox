// ReleaseAccountWizard.test.tsx — Proves the release job is read-only, searches with whatever words, period and
// scope the user sets (remembering them), lets the user tick changes in or out of the account, and offers the account
// and a Copilot prompt to copy.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installWizardTransports, readSnowTransport, resetWizardTransports, type SnowTransport } from '../transport/wizardTransports.ts';
import { isReadOnlySnowTransport } from '../review/readOnlyTransport.ts';
import { readReleaseAccount, type ReleaseChange } from './releaseAccount.ts';
import { useWizardJobStore } from '../shell/wizardJobStore.ts';
import ReleaseAccountWizard, { RELEASE_SEARCH_STORAGE_KEY } from './ReleaseAccountWizard.tsx';
import { copyEveryPromptPart } from '../shell/promptPartsTestSupport.ts';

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
const EMPTY_READ = { windowStart: new Date(2026, 0, 1), windowEnd: new Date(2026, 2, 31), allChanges: [], matchingChanges: [] };

beforeEach(() => {
  localStorage.clear();
  useWizardJobStore.setState({ jobs: {} });
  mockedReadReleaseAccount.mockReset();
  installWizardTransports({ snow: ORIGINAL_TRANSPORT });
});

afterEach(() => { resetWizardTransports(); });

async function findReleases() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Find releases' })); });
}

function readLastCriteria() {
  return mockedReadReleaseAccount.mock.calls.at(-1)?.[0];
}

describe('ReleaseAccountWizard', () => {
  it('guards ServiceNow as read-only while open and restores the connection on exit', () => {
    const { unmount } = render(<ReleaseAccountWizard onExit={vi.fn()} />);
    expect(isReadOnlySnowTransport(readSnowTransport())).toBe(true);
    unmount();
    expect(readSnowTransport()).toBe(ORIGINAL_TRANSPORT);
  });

  it('starts with ESI recon, my changes, the last 3 months and no cancelled changes', async () => {
    mockedReadReleaseAccount.mockResolvedValue(EMPTY_READ);
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    await findReleases();

    const criteria = readLastCriteria();
    expect(criteria?.includeTerms).toEqual(['ESI recon']);
    expect(criteria?.scope).toBe('mine');
    expect(criteria?.shouldSkipCancelled).toBe(true);
    expect((screen.getByLabelText(/^Period/) as HTMLSelectElement).value).toBe('3');
  });

  it('searches any words, words to leave out, anyone\'s changes and the user\'s own dates — and remembers them', async () => {
    mockedReadReleaseAccount.mockResolvedValue(EMPTY_READ);
    const { unmount } = render(<ReleaseAccountWizard onExit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Keep changes that mention/), { target: { value: 'Facets, EGWP' } });
    fireEvent.change(screen.getByLabelText(/Leave out changes that mention/), { target: { value: 'rollback' } });
    fireEvent.click(screen.getByLabelText(/Anyone's changes/));
    fireEvent.change(screen.getByLabelText(/^Period/), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    await findReleases();

    const criteria = readLastCriteria();
    expect(criteria?.includeTerms).toEqual(['Facets', 'EGWP']);
    expect(criteria?.excludeTerms).toEqual(['rollback']);
    expect(criteria?.scope).toBe('anyone');
    expect(criteria?.windowStart).toEqual(new Date(2026, 0, 1));
    expect(criteria?.windowEnd).toEqual(new Date(2026, 2, 31));
    expect(localStorage.getItem(RELEASE_SEARCH_STORAGE_KEY)).toContain('Facets, EGWP');

    unmount();
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    expect((screen.getByLabelText(/Keep changes that mention/) as HTMLInputElement).value).toBe('Facets, EGWP');
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-01-01');
  });

  it('carries over words saved by the first version of the job', () => {
    localStorage.setItem('snowWizard:releaseTopicTerms', 'ESI recon, Recon Service');
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    expect((screen.getByLabelText(/Keep changes that mention/) as HTMLInputElement).value).toBe('ESI recon, Recon Service');
  });

  it('holds the search, with the reason, while the dates are backwards or anyone\'s changes have no words', () => {
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/^Period/), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-05-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-04-01' } });
    expect(screen.getByRole('button', { name: 'Find releases' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('status').textContent).toContain('after');

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-06-01' } });
    fireEvent.change(screen.getByLabelText(/Keep changes that mention/), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText(/Anyone's changes/));
    expect(screen.getByRole('status').textContent).toContain('search word');
  });

  it('ticks the matching releases into the account and lets the user add another', async () => {
    mockedReadReleaseAccount.mockResolvedValue({ ...EMPTY_READ, allChanges: [ESI_CHANGE, OTHER_CHANGE], matchingChanges: [ESI_CHANGE] });
    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    await findReleases();

    expect(screen.getByText('1 of 2 changes read match your search')).toBeTruthy();
    const accountField = screen.getByLabelText(/Ready to copy or save/) as HTMLTextAreaElement;
    expect(accountField.value).toContain('CHG1: ESI Recon release');
    expect(accountField.value).not.toContain('CHG2');

    fireEvent.click(within(screen.getByRole('list', { name: 'Other changes' })).getByLabelText('Include CHG2'));
    expect((screen.getByLabelText(/Ready to copy or save/) as HTMLTextAreaElement).value).toContain('CHG2: Payroll release');
    const promptText = await copyEveryPromptPart();
    expect(promptText).toContain('CHG1: ESI Recon release');
    expect(promptText).toContain('January 1, 2026 to March 31, 2026');
  });

  it('picks up the read and the ticks when the user leaves and comes back, and Start over clears them', async () => {
    mockedReadReleaseAccount.mockResolvedValue({ ...EMPTY_READ, allChanges: [ESI_CHANGE, OTHER_CHANGE], matchingChanges: [ESI_CHANGE] });
    const firstVisit = render(<ReleaseAccountWizard onExit={vi.fn()} />);
    await findReleases();
    fireEvent.click(within(screen.getByRole('list', { name: 'Other changes' })).getByLabelText('Include CHG2'));
    firstVisit.unmount();

    render(<ReleaseAccountWizard onExit={vi.fn()} />);
    expect(screen.getByRole('note').textContent).toContain('Picked up where you left off');
    expect(screen.getByText('1 of 2 changes read match your search')).toBeTruthy();
    expect((screen.getByLabelText(/Ready to copy or save/) as HTMLTextAreaElement).value).toContain('CHG2: Payroll release');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.queryByText('1 of 2 changes read match your search')).toBeNull();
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
