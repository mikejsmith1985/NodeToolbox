// rcpNewChange.ts — The RCP checklist for a change that has not been created yet (GH #415).
//
// Before a change exists, three rules can be judged from what is typed — the window, the justification, and
// that a Director is named — and two cannot: the approval email can only be attached to a record that exists,
// and the risk level is calculated by ServiceNow on save. Those two are reported as "confirm once created"
// rather than guessed. The dates typed here are Central time, whatever the PC clock says.

import { formatInstantAsCentralWallClock, readCentralWallClockAsInstant } from '../../../utils/centralTime.ts';
import type { SnowReference } from '../hooks/useCrgState.ts';
import type { RcpApprovalEmailContext } from './rcpApprovalEmail.ts';
import {
  checkImplementationWindow,
  checkJustification,
  checkLeadTime,
  checkRequestedByIsDirector,
  completeRcpChecklist,
  describeCentralWindow,
  type RcpCheckResult,
} from './rcpRules.ts';

/** What the change builder holds that the RCP rules judge. */
export interface NewChangeRcpInput {
  /** The enabled Production environment (PRD, else PFIX); null when the change is not for Production. */
  productionEnvironment: {
    label: string;
    plannedStartUtc: string | null;
    plannedEndUtc: string | null;
    configItem: SnowReference;
  } | null;
  totalEstimateMinutes: number | null;
  requestedBy: SnowReference;
  justification: string;
  shortDescription: string;
  backoutPlan: string;
  /** The draft's own plan text, for AI Assist to work the email out from; optional for older callers. */
  description?: string;
  implementationPlan?: string;
  riskImpactAnalysis?: string;
  testPlan?: string;
  todayIso: string;
}

/** The checklist and the approval-email facts for a new change. */
export interface NewChangeRcpEvaluation {
  results: RcpCheckResult[];
  emailContext: RcpApprovalEmailContext;
}

/** A date-time typed into the builder (Central time) as an ISO instant, or null when there is none. */
export function readLocalDateTimeAsUtc(localDateTime: string): string | null {
  const instant = readCentralWallClockAsInstant(localDateTime);
  return instant ? instant.toISOString() : null;
}

/** An instant as the Central date-time the builder's date fields hold ("2026-10-16T19:00"), for writing a window back. */
export function formatUtcAsLocalDateTime(instantIso: string): string {
  return formatInstantAsCentralWallClock(new Date(instantIso));
}

/** The RCP checklist for a change still being built; null when it is not a Production change. */
export function evaluateNewChangeRcp(input: NewChangeRcpInput): NewChangeRcpEvaluation | null {
  const environment = input.productionEnvironment;
  if (environment === null) {
    return null;
  }
  const results = completeRcpChecklist([
    checkImplementationWindow({ ...environment, totalEstimateMinutes: input.totalEstimateMinutes }),
    checkRequestedByIsDirector(input.requestedBy, null),
    {
      ruleId: 'approval',
      title: 'Director approval attached',
      status: 'check',
      detail: 'Once the change is created, attach the Director\'s approval email to it — then re-check it in Modify Existing CHG.',
    },
    checkJustification(input.justification),
    checkLeadTime({ riskLabel: '', todayIso: input.todayIso, plannedStartUtc: environment.plannedStartUtc }),
  ], input);
  return {
    results,
    emailContext: {
      // No number until the change is created; the email asks the sender for it.
      changeNumber: '',
      shortDescription: input.shortDescription,
      environmentLabel: environment.label,
      windowText: describeCentralWindow(environment.plannedStartUtc, environment.plannedEndUtc),
      plannedStartUtc: environment.plannedStartUtc,
      plannedEndUtc: environment.plannedEndUtc,
      configItemName: environment.configItem.displayName,
      // Neither is typed into the builder, so the template marks both [CONFIRM] until they are read from the CI.
      ciOwnerName: '',
      directorName: '',
      riskLabel: '',
      justification: input.justification,
      backoutPlan: input.backoutPlan,
      description: input.description,
      implementationPlan: input.implementationPlan,
      riskImpactAnalysis: input.riskImpactAnalysis,
      testPlan: input.testPlan,
      requestedByName: input.requestedBy.displayName,
    },
  };
}
