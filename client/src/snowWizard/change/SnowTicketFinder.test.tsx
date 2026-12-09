// SnowTicketFinder.test.tsx — Checks searching for a ticket and the two things a hit can be turned into.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ServiceNow itself is the only thing faked, so the finder runs its real search code.
const { mockSnowFetch } = vi.hoisted(() => ({ mockSnowFetch: vi.fn() }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: mockSnowFetch }));

import SnowTicketFinder from './SnowTicketFinder.tsx';

const FOUND_TICKET = {
  number: 'CHG0012345', shortDescription: 'ESI monthly deploy', state: 'Closed', assignmentGroupName: 'ESI', createdOn: '2026-11-01', parentChangeNumber: '',
};
const FOUND_ROW = { number: 'CHG0012345', short_description: 'ESI monthly deploy', state: 'Closed', assignment_group: 'ESI', sys_created_on: '2026-11-01', change_request: '' };

async function searchFor(searchText: string, fieldName = 'Find a change (CHG)') {
  await userEvent.type(screen.getByRole('textbox', { name: fieldName }), searchText);
  await userEvent.click(screen.getByRole('button', { name: 'Search' }));
}

describe('SnowTicketFinder', () => {
  beforeEach(() => { mockSnowFetch.mockReset(); });

  it('lists the tickets ServiceNow found', async () => {
    mockSnowFetch.mockResolvedValue({ result: [FOUND_ROW] });
    render(<SnowTicketFinder onEditFirst={vi.fn()} onSaveAsIs={vi.fn()} ticketKind="chg" />);
    await searchFor('deploy');
    expect(mockSnowFetch.mock.calls[0][0]).toContain('short_descriptionLIKEdeploy');
    expect(await screen.findByText('CHG0012345 — ESI monthly deploy')).toBeInTheDocument();
    expect(screen.getByText('Closed · ESI · 2026-11-01')).toBeInTheDocument();
  });

  it('says so when nothing matches', async () => {
    mockSnowFetch.mockResolvedValue({ result: [] });
    render(<SnowTicketFinder onEditFirst={vi.fn()} onSaveAsIs={vi.fn()} ticketKind="ctask" />);
    await searchFor('nothing', 'Find a task (CTASK)');
    expect(await screen.findByText('Nothing matches “nothing”.')).toBeInTheDocument();
  });

  it('explains a refused search', async () => {
    mockSnowFetch.mockRejectedValue(new Error('SNow fetch failed: 401'));
    render(<SnowTicketFinder onEditFirst={vi.fn()} onSaveAsIs={vi.fn()} ticketKind="chg" />);
    await searchFor('x');
    expect(await screen.findByRole('alert')).toHaveTextContent('Reload this ServiceNow page');
  });

  it('saves a hit as it is and says what was saved', async () => {
    mockSnowFetch.mockResolvedValue({ result: [FOUND_ROW] });
    const handleSaveAsIs = vi.fn().mockResolvedValue('Saved “ESI monthly deploy” ✓');
    render(<SnowTicketFinder onEditFirst={vi.fn()} onSaveAsIs={handleSaveAsIs} ticketKind="chg" />);
    await searchFor('deploy');
    await userEvent.click(await screen.findByRole('button', { name: 'Save CHG0012345 as a template' }));
    expect(handleSaveAsIs).toHaveBeenCalledWith(FOUND_TICKET);
    expect(await screen.findByText('Saved “ESI monthly deploy” ✓')).toBeInTheDocument();
  });

  it('opens a hit to edit first, and shows a read failure', async () => {
    mockSnowFetch.mockResolvedValue({ result: [FOUND_ROW] });
    const handleEditFirst = vi.fn().mockImplementation(() => Promise.reject(new Error('CHG0012345 was not found.')));
    render(<SnowTicketFinder onEditFirst={handleEditFirst} onSaveAsIs={vi.fn()} ticketKind="chg" />);
    await searchFor('deploy');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit CHG0012345 before saving' }));
    expect(handleEditFirst).toHaveBeenCalledWith(FOUND_TICKET);
    expect(await screen.findByRole('alert')).toHaveTextContent('CHG0012345 was not found.');
  });
});
