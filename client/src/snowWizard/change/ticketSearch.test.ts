// ticketSearch.test.ts — Checks the CHG/CTASK finder's query building and result reading.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSnowFetch } = vi.hoisted(() => ({ mockSnowFetch: vi.fn() }));
vi.mock('../../services/snowApi.ts', () => ({ snowFetch: mockSnowFetch }));

import { buildTicketSearchPath, buildTicketSearchQuery, readTicketSearchResults, searchSnowTickets } from './ticketSearch.ts';

describe('buildTicketSearchQuery', () => {
  it('looks up a full number exactly, whatever its case', () => {
    expect(buildTicketSearchQuery('chg', ' chg0012345 ')).toBe('number=CHG0012345');
    expect(buildTicketSearchQuery('ctask', 'ctask0099')).toBe('number=CTASK0099');
  });

  it('searches short descriptions and numbers, newest first, for anything else', () => {
    expect(buildTicketSearchQuery('chg', 'ESI deploy')).toBe('short_descriptionLIKEESI deploy^ORnumberLIKEESI deploy^ORDERBYDESCsys_created_on');
  });

  it('treats a number of the other kind as words', () => {
    expect(buildTicketSearchQuery('ctask', 'CHG0012345')).toContain('short_descriptionLIKECHG0012345');
  });

  it('strips the query separator so typed text cannot add conditions', () => {
    expect(buildTicketSearchQuery('chg', 'deploy^active=false')).toBe('short_descriptionLIKEdeploy active=false^ORnumberLIKEdeploy active=false^ORDERBYDESCsys_created_on');
  });

  it('returns null when nothing searchable was typed', () => {
    expect(buildTicketSearchQuery('chg', '   ')).toBeNull();
    expect(buildTicketSearchQuery('chg', '^^')).toBeNull();
  });
});

describe('buildTicketSearchPath', () => {
  it('targets the right table with display values and a result cap', () => {
    const searchPath = buildTicketSearchPath('ctask', 'CTASK001') ?? '';
    expect(searchPath.startsWith('/api/now/table/change_task?sysparm_query=number%3DCTASK001')).toBe(true);
    expect(searchPath).toContain('sysparm_display_value=true');
    expect(searchPath).toContain('sysparm_limit=25');
    expect(buildTicketSearchPath('chg', 'x')).toContain('/api/now/table/change_request?');
  });
});

describe('readTicketSearchResults', () => {
  it('reads plain and wrapped values and drops rows with no number', () => {
    expect(readTicketSearchResults({
      result: [
        { number: 'CHG001', short_description: 'Deploy', state: 'New', assignment_group: 'ESI', sys_created_on: '2026-12-01', change_request: '' },
        { number: { display_value: 'CTASK002' }, short_description: { display_value: 'Smoke test' }, change_request: { display_value: 'CHG001' } },
        { number: '', short_description: 'No number' },
      ],
    })).toEqual([
      { number: 'CHG001', shortDescription: 'Deploy', state: 'New', assignmentGroupName: 'ESI', createdOn: '2026-12-01', parentChangeNumber: '' },
      { number: 'CTASK002', shortDescription: 'Smoke test', state: '', assignmentGroupName: '', createdOn: '', parentChangeNumber: 'CHG001' },
    ]);
  });

  it('returns no rows for a reply without a result list', () => {
    expect(readTicketSearchResults(null)).toEqual([]);
    expect(readTicketSearchResults({ result: 'oops' })).toEqual([]);
  });
});

describe('searchSnowTickets', () => {
  beforeEach(() => { mockSnowFetch.mockReset(); });

  it('does not ask ServiceNow when the search is empty', async () => {
    await expect(searchSnowTickets('chg', ' ')).resolves.toEqual([]);
    expect(mockSnowFetch).not.toHaveBeenCalled();
  });

  it('returns the rows ServiceNow found', async () => {
    mockSnowFetch.mockResolvedValue({ result: [{ number: 'CHG9', short_description: 'Patch' }] });
    const foundTickets = await searchSnowTickets('chg', 'patch');
    expect(foundTickets.map((ticket) => ticket.number)).toEqual(['CHG9']);
  });
});
