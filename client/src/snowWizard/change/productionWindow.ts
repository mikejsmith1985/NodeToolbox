// productionWindow.ts — Whether a draft's Production window breaks the restricted change period, and the next one allowed (pure).
//
// The rule used to show only among the final checks, after the text had been written around the dates and Copilot had
// passed it (GH #544). It is judged here from the dates alone, so the Wizard can say so as they are typed. The rule
// itself is Toolbox's (rcpRules.ts); nothing about it is restated.

import { formatUtcAsLocalDateTime, readLocalDateTimeAsUtc } from '../../views/SnowHub/rcp/rcpNewChange.ts';
import { readRcpRulesEnabled } from '../../views/SnowHub/rcp/rcpApprovalEmail.ts';
import { readRcpPolicy } from '../../views/SnowHub/rcp/rcpPolicy.ts';
import { checkImplementationWindow, describeCentralWindow, findNextApprovedWindow, isRcpPeriodActive, readCentralTodayIso } from '../../views/SnowHub/rcp/rcpRules.ts';
import { readPlannedWindowMinutes } from '../../views/SnowHub/ctaskDurations.ts';
import { readProductionEnvironmentKey, type CrgDraftState } from './changeDraft.ts';

/** A window in the form the date boxes hold. */
export interface PlannedWindow {
  plannedStartDate: string;
  plannedEndDate: string;
}

/** Why the planned Production window is not allowed, and the next allowed night of the same length. */
export interface BrokenWindowRule {
  reason: string;
  /** Null when work this long fits no allowed night. */
  nextWindow: (PlannedWindow & { label: string }) | null;
}

/** The draft's Production dates, or null when it is not for Production or a date is still missing. */
function readProductionWindow(draft: CrgDraftState): PlannedWindow | null {
  const productionKey = readProductionEnvironmentKey(draft);
  if (productionKey === null) return null;
  const { plannedStartDate, plannedEndDate } = draft[productionKey === 'prd' ? 'prdEnvironment' : 'pfixEnvironment'];
  return plannedStartDate && plannedEndDate ? { plannedStartDate, plannedEndDate } : null;
}

/** The next allowed night that holds the same number of minutes, as date-box values and in words. */
function findNextWindow(windowMinutes: number, now: Date): BrokenWindowRule['nextWindow'] {
  const nextWindow = findNextApprovedWindow({ nowUtc: now.toISOString(), durationMinutes: windowMinutes, riskLabel: '' });
  return nextWindow && {
    plannedStartDate: formatUtcAsLocalDateTime(nextWindow.plannedStartUtc),
    plannedEndDate: formatUtcAsLocalDateTime(nextWindow.plannedEndUtc),
    label: describeCentralWindow(nextWindow.plannedStartUtc, nextWindow.plannedEndUtc),
  };
}

/** The broken window rule, or null when the dates are allowed, not both typed yet, or the restricted period is over. */
export function readBrokenWindowRule(draft: CrgDraftState, now: Date = new Date()): BrokenWindowRule | null {
  const plannedWindow = readProductionWindow(draft);
  if (plannedWindow === null || !readRcpPolicy().window.isOn) return null;
  const plannedStartUtc = readLocalDateTimeAsUtc(plannedWindow.plannedStartDate);
  if (!isRcpPeriodActive(readRcpRulesEnabled(), readCentralTodayIso(now), plannedStartUtc)) return null;
  const windowCheck = checkImplementationWindow({
    plannedStartUtc,
    plannedEndUtc: readLocalDateTimeAsUtc(plannedWindow.plannedEndDate),
    totalEstimateMinutes: null,
  });
  if (windowCheck.status !== 'fail') return null;
  const windowMinutes = readPlannedWindowMinutes(plannedWindow.plannedStartDate, plannedWindow.plannedEndDate);
  return { reason: windowCheck.detail, nextWindow: windowMinutes === null ? null : findNextWindow(windowMinutes, now) };
}
