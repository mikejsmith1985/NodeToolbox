// ProductionPaperworkStep.test.tsx — Proves the paperwork step is skipped with its reason, and otherwise offers the email and the PDF.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { snowFetch } from '../../../services/snowApi.ts';
import { openChangePlanForPrinting } from '../../../views/SnowHub/rcp/changePlanDocument.ts';
import { useCrgState } from '../../../views/SnowHub/hooks/useCrgState.ts';
import { createChangeWizardSession } from '../changeWizardSession.ts';
import type { PaperworkNeed } from '../changeWizardSteps.ts';
import ProductionPaperworkStep from './ProductionPaperworkStep.tsx';

vi.mock('../../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../../services/snowApi.ts', () => ({ snowFetch: vi.fn() }));
vi.mock('../../../views/SnowHub/rcp/changePlanDocument.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../views/SnowHub/rcp/changePlanDocument.ts')>()),
  openChangePlanForPrinting: vi.fn(() => true),
}));

const NEEDED: PaperworkNeed = { isNeeded: true, reason: 'This Production change falls in the restricted change period, so a Director must approve it.' };
const NOT_NEEDED: PaperworkNeed = { isNeeded: false, reason: 'No Production environment is in this change, so no approval email or change plan PDF is needed.' };

function Harness({ paperworkNeed, updateSession, isProduction }: { paperworkNeed: PaperworkNeed; updateSession: () => void; isProduction: boolean }) {
  const crg = useCrgState({ storageKey: `snowWizard:change:paperwork-${String(isProduction)}` });
  const draft = isProduction ? { ...crg.state, prdEnvironment: { ...crg.state.prdEnvironment, isEnabled: true, plannedStartDate: '2026-11-07T19:00', plannedEndDate: '2026-11-07T21:00', configItem: { sysId: 'ci-1', displayName: 'Payments API' } } } : crg.state;
  return <ProductionPaperworkStep crg={{ ...crg, state: draft }} session={createChangeWizardSession('create')} updateSession={updateSession} goToStep={vi.fn()} paperworkNeed={paperworkNeed} />;
}

describe('ProductionPaperworkStep', () => {
  it('is skipped with the reason when it is not needed', () => {
    render(<Harness paperworkNeed={NOT_NEEDED} updateSession={vi.fn()} isProduction={false} />);
    expect(screen.getByText(/Nothing to do here\. No Production environment/)).toBeTruthy();
  });

  it('shows the ready template email first, and counts copying it as done', async () => {
    const updateSession = vi.fn();
    render(<Harness paperworkNeed={NEEDED} updateSession={updateSession} isProduction />);
    const emailField = screen.getByLabelText('Your approval email') as HTMLTextAreaElement;
    expect(emailField.value.trim()).not.toBe('');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy the email' })); });
    expect(updateSession).toHaveBeenCalledWith({ isPaperworkDone: true });
  });

  it('addresses the email to the CI owner\'s manager, read from ServiceNow, never to the CI owner', async () => {
    vi.mocked(snowFetch).mockResolvedValueOnce({ result: {
      owned_by: { value: 'user-1', display_value: 'Lee, Jordan' }, 'owned_by.manager': { value: 'user-2', display_value: 'Kim, Robin' },
    } });
    render(<Harness paperworkNeed={NEEDED} updateSession={vi.fn()} isProduction />);

    await waitFor(() => expect((screen.getByLabelText('Your approval email') as HTMLTextAreaElement).value).toContain('Hello Kim, Robin,'));
    expect((screen.getByLabelText('Your approval email') as HTMLTextAreaElement).value).toContain('CI owner: Lee, Jordan');
    expect(screen.getByText(/new email to the CI owner's director or manager/)).toBeTruthy();
  });

  it('asks for the name when ServiceNow does not give one', () => {
    render(<Harness paperworkNeed={NEEDED} updateSession={vi.fn()} isProduction />);
    expect((screen.getByLabelText('Your approval email') as HTMLTextAreaElement).value).toContain("Hello [CONFIRM: name of the CI owner's director or manager],");
  });

  it('folds the Copilot round away as optional polish, and shows the polished email in place of the template', () => {
    render(<Harness paperworkNeed={NEEDED} updateSession={vi.fn()} isProduction />);
    const polishFold = screen.getByText('Polish this email with Copilot (optional)').closest('details') as HTMLDetailsElement;
    expect(polishFold.open).toBe(false);
    expect(within(polishFold).getByRole('button', { name: /^Copy part 1 of \d+$/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: '=== EMAIL ===\nHello Dana, please approve.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the email' }));
    expect((screen.getByLabelText('Your approval email (polished by Copilot)') as HTMLTextAreaElement).value).toBe('Hello Dana, please approve.');
  });

  it('opens the change plan and counts it as done, or lets the user do it all later', () => {
    const updateSession = vi.fn();
    render(<Harness paperworkNeed={NEEDED} updateSession={updateSession} isProduction />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the change plan to save as PDF' }));
    expect(openChangePlanForPrinting).toHaveBeenCalledWith(expect.stringContaining('New change'));
    expect(updateSession).toHaveBeenCalledWith({ isPaperworkDone: true });

    updateSession.mockClear();
    fireEvent.click(screen.getByRole('button', { name: "I'll do this later" }));
    expect(updateSession).toHaveBeenCalledWith({ isPaperworkDone: true });
    expect(screen.queryByText(/after the change is created/)).toBeNull();
  });

  it('reads an AI Mode email without its intro or closing offer, and never takes a question for the email (GH #499)', () => {
    render(<Harness paperworkNeed={NEEDED} updateSession={vi.fn()} isProduction />);

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'Is Park, Alex the Director?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the email' }));
    expect(screen.getByText(/answer it in its chat/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), {
      target: { value: 'Here is your email.\n\nSubject: RCP approval\n\nHello Dana, please approve.\n\nWould you like me to shorten it?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Read the email' }));
    expect(screen.getByDisplayValue('Subject: RCP approval\n\nHello Dana, please approve.', { normalizer: (text) => text })).toBeTruthy();
  });
});
