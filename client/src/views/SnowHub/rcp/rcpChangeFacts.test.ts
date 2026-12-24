// rcpChangeFacts.test.ts — Reading what the RCP rules judge off an existing change, and judging it (GH #415).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { snowFetch } from '../../../services/snowApi.ts';
import {
  buildRcpApprovalEmailContext,
  evaluateRcpChecklist,
  fetchMyInFlightProductionChanges,
  fetchRcpChangeFacts,
  type RcpChangeFacts,
} from './rcpChangeFacts.ts';

vi.mock('../../../services/snowApi.ts', () => ({ snowFetch: vi.fn() }));

const CHANGE_RECORD = {
  sys_id: { value: 'chg-1', display_value: 'chg-1' },
  number: { value: 'CHG0012345', display_value: 'CHG0012345' },
  state: { value: '-2', display_value: 'Scheduled' },
  risk: { value: '3', display_value: 'Moderate' },
  start_date: { value: '2026-10-10 00:30:00', display_value: '10/09/2026 07:30:00 PM' },
  end_date: { value: '2026-10-10 08:00:00', display_value: '10/10/2026 03:00:00 AM' },
  requested_by: { value: 'user-dir', display_value: 'Lee, Jordan' },
  cmdb_ci: { value: 'ci-recon', display_value: 'Recon Service' },
  justification: { value: 'Fixes premiums.', display_value: 'Fixes premiums.' },
  short_description: { value: 'Recon | deploy v1.5 | PRD', display_value: 'Recon | deploy v1.5 | PRD' },
  backout_plan: { value: 'Redeploy v1.4.', display_value: 'Redeploy v1.4.' },
  u_environment: { value: 'prd', display_value: 'PRD' },
  approval_set: { value: '2026-10-02 15:00:00', display_value: '10/02/2026 10:00:00 AM' },
  sys_created_on: { value: '2026-10-01 14:00:00', display_value: '10/01/2026 09:00:00 AM' },
};
const TASK_DESCRIPTION = 'Deploy.\n• Implementation: 1 hour\n• Post-deployment validation/monitoring: 30 minutes\n• Backout/recovery and restoration validation: 1 hour';

const CI_RECORD = {
  owned_by: { value: 'user-dir', display_value: 'Lee, Jordan' },
  'owned_by.manager': { value: 'user-boss', display_value: 'Kim, Robin' },
};

/** A fake ServiceNow answering each read by its path; `failing` names reads that throw. */
function installServiceNow(failing: string[] = [], ciRecord: Record<string, unknown> = CI_RECORD) {
  vi.mocked(snowFetch).mockImplementation(async (path: string) => {
    if (failing.some((part) => path.includes(part))) throw new Error('403');
    if (path.startsWith('/api/now/table/change_request/')) return { result: CHANGE_RECORD };
    if (path.startsWith('/api/now/table/cmdb_ci/')) return { result: ciRecord };
    if (path.startsWith('/api/now/attachment')) return { result: [{ file_name: 'Director approval.msg' }] };
    if (path.startsWith('/api/now/table/change_task')) {
      return { result: [{ number: { value: 'CTASK1', display_value: 'CTASK1' }, description: { value: TASK_DESCRIPTION, display_value: TASK_DESCRIPTION } }] };
    }
    return {};
  });
}

describe('fetchRcpChangeFacts', () => {
  beforeEach(() => {
    vi.mocked(snowFetch).mockReset();
  });

  it('reads the change\'s window in UTC, its people, its CI owner, attachments and CTASK estimates', async () => {
    installServiceNow();

    const facts = await fetchRcpChangeFacts('chg-1');

    expect(facts).toEqual(expect.objectContaining({
      changeNumber: 'CHG0012345',
      stateLabel: 'Scheduled',
      riskLabel: 'Moderate',
      isProduction: true,
      plannedStartUtc: '2026-10-10T00:30:00Z',
      plannedEndUtc: '2026-10-10T08:00:00Z',
      requestedBy: { sysId: 'user-dir', displayName: 'Lee, Jordan' },
      ciOwner: { sysId: 'user-dir', displayName: 'Lee, Jordan' },
      ciOwnerManager: { sysId: 'user-boss', displayName: 'Kim, Robin' },
      attachmentFileNames: ['Director approval.msg'],
      totalEstimateMinutes: 150,
      submittedAtUtc: '2026-10-02T15:00:00Z',
      raisedAtUtc: '2026-10-01T14:00:00Z',
    }));
  });

  it('measures the lead time from when it went for approval, and keeps no raised date for a change still in New (GH #475)', async () => {
    installServiceNow();
    const facts = await fetchRcpChangeFacts('chg-1');
    const leadTime = evaluateRcpChecklist(facts, '2026-10-08').find((result) => result.ruleId === 'leadTime');
    expect(leadTime?.status).toBe('pass');
    vi.mocked(snowFetch).mockImplementation(async (path: string) => (path.startsWith('/api/now/table/change_request/')
      ? { result: { ...CHANGE_RECORD, state: { value: '-5', display_value: 'New' }, approval_set: { value: '', display_value: '' } } }
      : {}));
    expect((await fetchRcpChangeFacts('chg-1')).raisedAtUtc).toBeNull();
  });

  it('reports what it could not read as unknown rather than failing the whole check', async () => {
    installServiceNow(['/api/now/attachment', '/cmdb_ci/']);

    const facts = await fetchRcpChangeFacts('chg-1');

    expect(facts.attachmentFileNames).toBeNull();
    expect(facts.ciOwner).toBeNull();
  });
});

describe('evaluateRcpChecklist', () => {
  it('judges all five rules for the change', async () => {
    installServiceNow();
    const facts: RcpChangeFacts = await fetchRcpChangeFacts('chg-1');

    const results = evaluateRcpChecklist(facts, '2026-10-05');

    expect(results.map((result) => [result.ruleId, result.status])).toEqual([
      ['window', 'pass'],
      ['director', 'pass'],
      ['approval', 'pass'],
      ['justification', 'check'],
      ['leadTime', 'pass'],
    ]);
  });
});

describe('buildRcpApprovalEmailContext', () => {
  it('words the email facts from the change, addressed to the CI owner\'s manager', async () => {
    installServiceNow();
    const facts = await fetchRcpChangeFacts('chg-1');

    expect(buildRcpApprovalEmailContext(facts)).toEqual(expect.objectContaining({
      changeNumber: 'CHG0012345',
      directorName: 'Kim, Robin',
      windowText: 'Fri 2026-10-09 7:30 PM → Sat 2026-10-10 3:00 AM CT',
      configItemName: 'Recon Service',
      ciOwnerName: 'Lee, Jordan',
      plannedStartUtc: '2026-10-10T00:30:00Z',
      environmentLabel: 'PRD',
    }));
  });
});

describe('who the approval email goes to when the CI is only partly filled in', () => {
  it('leaves the name blank rather than falling back to the CI owner or the requester', async () => {
    installServiceNow([], { owned_by: CI_RECORD.owned_by });

    expect(buildRcpApprovalEmailContext(await fetchRcpChangeFacts('chg-1'))).toEqual(expect.objectContaining({ ciOwnerName: 'Lee, Jordan', directorName: '' }));
  });

  it('uses the managed-by person and their manager when the CI has no owner', async () => {
    installServiceNow([], {
      managed_by: { value: 'user-m', display_value: 'Park, Alex' }, 'managed_by.manager': { value: 'user-n', display_value: 'Diaz, Sam' },
    });

    expect(buildRcpApprovalEmailContext(await fetchRcpChangeFacts('chg-1'))).toEqual(expect.objectContaining({ ciOwnerName: 'Park, Alex', directorName: 'Diaz, Sam' }));
  });
});

describe('fetchMyInFlightProductionChanges', () => {
  beforeEach(() => {
    vi.mocked(snowFetch).mockReset();
  });

  it('lists my active Production changes that are in Assess, Authorize or Scheduled', async () => {
    const changeRow = (sysId: string, state: string, environment: string) => ({
      sys_id: { value: sysId, display_value: sysId },
      number: { value: `CHG-${sysId}`, display_value: `CHG-${sysId}` },
      state: { value: state, display_value: state },
      u_environment: { value: environment.toLowerCase(), display_value: environment },
    });
    vi.mocked(snowFetch).mockResolvedValue({ result: [
      changeRow('a', 'Scheduled', 'PRD'),
      changeRow('b', 'Implement', 'PRD'),
      changeRow('c', 'Assess', 'REL'),
      changeRow('d', 'Authorize', 'PFIX'),
    ] });

    const changes = await fetchMyInFlightProductionChanges();

    expect(changes).toEqual([
      { changeSysId: 'a', changeNumber: 'CHG-a', stateLabel: 'Scheduled' },
      { changeSysId: 'd', changeNumber: 'CHG-d', stateLabel: 'Authorize' },
    ]);
    expect(vi.mocked(snowFetch).mock.calls[0][0]).toContain(encodeURIComponent('assigned_to=javascript:gs.getUserID()^active=true'));
  });
});
