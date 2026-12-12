// rcpNewChange.test.ts — The RCP checklist for a change that has not been created yet (GH #415).

import { describe, expect, it } from 'vitest';

import { evaluateNewChangeRcp, formatUtcAsLocalDateTime, readLocalDateTimeAsUtc, type NewChangeRcpInput } from './rcpNewChange.ts';

const INPUT: NewChangeRcpInput = {
  productionEnvironment: {
    label: 'PRD',
    plannedStartUtc: '2026-10-10T00:30:00Z',
    plannedEndUtc: '2026-10-10T08:00:00Z',
    configItem: { sysId: 'ci-1', displayName: 'Recon Service' },
  },
  totalEstimateMinutes: 150,
  requestedBy: { sysId: 'dir', displayName: 'Lee, Jordan' },
  justification: 'Must deploy during RCP; delaying until after Jan 19 misses the Nov 1 regulatory deadline.',
  shortDescription: 'Recon deploy',
  backoutPlan: 'Redeploy v1.4.',
  todayIso: '2026-10-05',
};

describe('evaluateNewChangeRcp', () => {
  it('judges the window and justification now, and says what can only be confirmed once the change exists', () => {
    const evaluation = evaluateNewChangeRcp(INPUT);

    expect(evaluation?.results.map((result) => [result.ruleId, result.status])).toEqual([
      ['window', 'pass'],
      ['director', 'check'],
      ['approval', 'check'],
      ['justification', 'pass'],
      ['leadTime', 'check'],
    ]);
    expect(evaluation?.results.find((result) => result.ruleId === 'approval')?.detail).toMatch(/once the change is created/i);
    expect(evaluation?.emailContext).toEqual(expect.objectContaining({ directorName: 'Lee, Jordan', configItemName: 'Recon Service', environmentLabel: 'PRD', ciOwnerName: '' }));
    expect(evaluation?.emailContext.plannedStartUtc).toBe('2026-10-10T00:30:00Z');
    expect(evaluation?.emailContext.plannedEndUtc).toBe('2026-10-10T08:00:00Z');
  });

  it('hands the draft\'s plan text and Requested By to the approval email, and leaves the change number for Copilot', () => {
    const evaluation = evaluateNewChangeRcp({
      ...INPUT, implementationPlan: 'Deploy v1.5.', riskImpactAnalysis: 'Read-only for 20 minutes.', testPlan: 'REL regression.', description: 'Recon v1.5',
    });

    expect(evaluation?.emailContext).toEqual(expect.objectContaining({
      changeNumber: '',
      implementationPlan: 'Deploy v1.5.',
      riskImpactAnalysis: 'Read-only for 20 minutes.',
      testPlan: 'REL regression.',
      description: 'Recon v1.5',
      requestedByName: INPUT.requestedBy.displayName,
    }));
  });

  it('does not apply when no Production environment is enabled', () => {
    expect(evaluateNewChangeRcp({ ...INPUT, productionEnvironment: null })).toBeNull();
  });
});

describe('readLocalDateTimeAsUtc', () => {
  it('reads a typed local date-time as an instant, and nothing as nothing', () => {
    // Central time, whatever the PC's zone: 7:30pm CDT is 00:30 UTC the next day.
    expect(readLocalDateTimeAsUtc('2026-10-09T19:30')).toBe('2026-10-10T00:30:00.000Z');
    expect(readLocalDateTimeAsUtc('')).toBeNull();
    expect(readLocalDateTimeAsUtc('not a date')).toBeNull();
  });
});

describe('formatUtcAsLocalDateTime', () => {
  it('writes an instant back as the local date-time the builder\'s date fields hold', () => {
    const typedLocalDateTime = '2026-10-16T19:00';

    expect(formatUtcAsLocalDateTime('2026-10-17T00:00:00.000Z')).toBe(typedLocalDateTime);
  });
});
