// rcpRules.ts — The RCP rules every Production change must meet through 19 Jan 2027 (GH #415).
//
// Change Management's restricted change period adds five requirements to Production and Production-impacting
// changes: an approved window (Friday–Sunday nights only, never 5 AM–7 PM Central), the Director-level Service
// Owner as Requested By, that Director's email approval attached, a justification for changing during the
// period, and early submission for Moderate and High risk. Each rule here is pure and judges facts it is
// handed, so the same checklist serves a new change, an existing one, and a sweep of every in-flight change.

import { CENTRAL_TIME_ZONE } from '../../../utils/centralTime.ts';
import { formatMinutes } from '../ctaskDurations.ts';
import type { SnowReference } from '../hooks/useCrgState.ts';

/** pass = meets the rule; fail = does not; check = a person must confirm what Toolbox cannot read. */
export type RcpCheckStatus = 'pass' | 'fail' | 'check';

/** One rule's verdict, in words a change owner can act on. */
export interface RcpCheckResult {
  ruleId: 'window' | 'director' | 'approval' | 'justification' | 'leadTime';
  title: string;
  status: RcpCheckStatus;
  detail: string;
}

/** The last day the RCP rules apply. */
export const RCP_LAST_DAY_ISO = '2027-01-19';
// Implementation may only START on these nights (a night runs 7 PM to 5 AM the next morning).
const ALLOWED_NIGHT_WEEKDAYS = new Set(['Fri', 'Sat', 'Sun']);
const NIGHT_START_HOUR = 19;
const NIGHT_END_HOUR = 5;
const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_HOUR = 3_600_000;
const LEAD_TIME_BUSINESS_DAYS = 3;
// Risk levels that need Change Management's extra review time.
const EARLY_SUBMISSION_RISK_PATTERN = /moderate|high/i;
const APPROVAL_FILE_PATTERN = /\.(msg|eml|pdf)$/i;
// What a justification must cover, each recognised by the words people use for it.
const JUSTIFICATION_PARTS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'why it must happen during RCP', pattern: /\brcp\b|restricted change|freeze|during (the )?(holiday|period)|cannot wait|must (be )?(deploy|implement|happen|occur)/i },
  { label: 'the impact of waiting until after Jan 19', pattern: /delay|after jan|until jan|postpon|wait(ing)?\b|defer/i },
  { label: 'the time-sensitive business or operational need', pattern: /deadline|time.?sensitive|urgent|regulat|complian|by (nov|dec|jan|oct)|member|customer|revenue|outage/i },
];

/** Each rule's name, shared by the check and its plain-English description so the two never drift. */
export const RCP_RULE_TITLES = {
  window: 'Approved implementation window',
  director: 'Director listed as Requested By',
  approval: 'Director approval attached',
  justification: 'Justification for changing during RCP',
  leadTime: 'Submitted early enough',
} as const;

/** One restricted-change-period rule in words: its name and what passes it. */
export interface RcpRuleDescription {
  title: string;
  passesWhen: string;
}

function formatHourOfDay(hour: number): string {
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/**
 * The five restricted-change-period rules in plain words, built from the same constants the checks use — so the
 * explanation always states the nights, hours and lead time that are actually enforced.
 */
export function describeRcpRules(): RcpRuleDescription[] {
  const nights = [...ALLOWED_NIGHT_WEEKDAYS].join(', ');
  return [
    { title: RCP_RULE_TITLES.window, passesWhen: `Work starts on a ${nights} night (${formatHourOfDay(NIGHT_START_HOUR)} to ${formatHourOfDay(NIGHT_END_HOUR)} Central), ends inside that night, and the task estimates for implementation, validation and backout fit in the window.` },
    { title: RCP_RULE_TITLES.director, passesWhen: "Requested By is the Director-level Service Owner of the change's configuration item." },
    { title: RCP_RULE_TITLES.approval, passesWhen: "The Director's approval is attached as an email (.msg / .eml) or a PDF." },
    { title: RCP_RULE_TITLES.justification, passesWhen: `The justification explains ${JUSTIFICATION_PARTS.map((part) => part.label).join('; ')}.` },
    { title: RCP_RULE_TITLES.leadTime, passesWhen: `A Moderate or High risk change is submitted at least ${LEAD_TIME_BUSINESS_DAYS} business days before it starts.` },
  ];
}

/** The Central Time calendar facts of one instant. */
interface CentralTimeParts {
  dateIso: string;
  weekday: string;
  hour: number;
  minute: number;
  label: string;
}

/** Reads an instant as Central Time: its calendar day, weekday, hour and a readable label. */
function readCentralTimeParts(instantIso: string): CentralTimeParts {
  const formattedParts = new Intl.DateTimeFormat('en-US', {
    timeZone: CENTRAL_TIME_ZONE, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instantIso));
  const partValue = (partType: string) => formattedParts.find((part) => part.type === partType)?.value ?? '';
  const hour = Number(partValue('hour'));
  const minute = Number(partValue('minute'));
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return {
    dateIso: `${partValue('year')}-${partValue('month')}-${partValue('day')}`,
    weekday: partValue('weekday'),
    hour,
    minute,
    label: `${partValue('weekday')} ${displayHour}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`,
  };
}

/** A calendar day moved by a number of days. */
function shiftCalendarDay(dateIso: string, dayCount: number): string {
  const shiftedDate = new Date(`${dateIso}T00:00:00Z`);
  shiftedDate.setUTCDate(shiftedDate.getUTCDate() + dayCount);
  return shiftedDate.toISOString().slice(0, 10);
}

/** The weekday of a calendar day. */
function readWeekday(dateIso: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${dateIso}T00:00:00Z`));
}

/** Why a planned window breaks the night rule, or null when it sits inside one allowed night. */
function findNightRuleBreach(start: CentralTimeParts, end: CentralTimeParts): string | null {
  const isStartAtNight = start.hour >= NIGHT_START_HOUR || start.hour < NIGHT_END_HOUR;
  if (!isStartAtNight) {
    return `It starts ${start.label} CT — no work is allowed between 5:00 AM and 7:00 PM CT.`;
  }
  const nightDateIso = start.hour >= NIGHT_START_HOUR ? start.dateIso : shiftCalendarDay(start.dateIso, -1);
  const nightWeekday = readWeekday(nightDateIso);
  if (!ALLOWED_NIGHT_WEEKDAYS.has(nightWeekday)) {
    return `It runs on ${nightWeekday} night — implementations are only allowed Friday, Saturday or Sunday night.`;
  }
  const isEndSameEvening = end.dateIso === nightDateIso && end.hour >= NIGHT_START_HOUR;
  const isEndNextMorning = end.dateIso === shiftCalendarDay(nightDateIso, 1)
    && (end.hour < NIGHT_END_HOUR || (end.hour === NIGHT_END_HOUR && end.minute === 0));
  return isEndSameEvening || isEndNextMorning ? null : `It ends ${end.label} CT — the window must close by 5:00 AM CT.`;
}

/**
 * Rule 1: the planned window sits inside one allowed night (starting Fri, Sat or Sun, 7 PM–5 AM CT), and
 * implementation, validation and backout together fit inside it.
 */
export function checkImplementationWindow(input: {
  plannedStartUtc: string | null;
  plannedEndUtc: string | null;
  totalEstimateMinutes: number | null;
}): RcpCheckResult {
  const title = RCP_RULE_TITLES.window;
  if (!input.plannedStartUtc || !input.plannedEndUtc) {
    return { ruleId: 'window', title, status: 'fail', detail: 'The change has no planned start and end to check.' };
  }
  const start = readCentralTimeParts(input.plannedStartUtc);
  const end = readCentralTimeParts(input.plannedEndUtc);
  const windowMinutes = Math.round((Date.parse(input.plannedEndUtc) - Date.parse(input.plannedStartUtc)) / MILLISECONDS_PER_MINUTE);
  const windowText = `${start.label} → ${end.label} CT (${formatMinutes(Math.max(windowMinutes, 0))})`;
  const breach = windowMinutes <= 0 ? 'It ends before it starts.' : findNightRuleBreach(start, end);
  if (breach !== null) {
    return { ruleId: 'window', title, status: 'fail', detail: `${windowText}. ${breach}` };
  }
  if (input.totalEstimateMinutes === null) {
    return { ruleId: 'window', title, status: 'check', detail: `${windowText}. No duration estimates — confirm implementation, validation and backout all fit.` };
  }
  if (input.totalEstimateMinutes > windowMinutes) {
    return { ruleId: 'window', title, status: 'fail', detail: `${windowText}, but implementation, validation and backout need ${formatMinutes(input.totalEstimateMinutes)}.` };
  }
  return { ruleId: 'window', title, status: 'pass', detail: `${windowText}; implementation, validation and backout need ${formatMinutes(input.totalEstimateMinutes)}.` };
}

/** Rule 2: the Director-level Service Owner of the impacted CI is listed in Requested By. */
export function checkRequestedByIsDirector(requestedBy: SnowReference, ciOwner: SnowReference | null): RcpCheckResult {
  const title = RCP_RULE_TITLES.director;
  if (!requestedBy.sysId && !requestedBy.displayName.trim()) {
    return { ruleId: 'director', title, status: 'fail', detail: 'Requested By is empty — list the CI\'s Director-level Service Owner.' };
  }
  if (ciOwner === null || (!ciOwner.sysId && !ciOwner.displayName.trim())) {
    return { ruleId: 'director', title, status: 'check', detail: `Requested By is ${requestedBy.displayName}. The CI's owner could not be read — confirm this is the Director-level Service Owner.` };
  }
  const isSamePerson = requestedBy.sysId && ciOwner.sysId
    ? requestedBy.sysId === ciOwner.sysId
    : requestedBy.displayName.trim().toLowerCase() === ciOwner.displayName.trim().toLowerCase();
  return isSamePerson
    ? { ruleId: 'director', title, status: 'pass', detail: `Requested By is ${requestedBy.displayName}, the CI's owner.` }
    : { ruleId: 'director', title, status: 'check', detail: `Requested By is ${requestedBy.displayName}, but the CI's owner is ${ciOwner.displayName} — confirm which is the Director-level Service Owner.` };
}

/** Rule 3: the Director's email approval is attached (an .msg, .eml or .pdf file). */
export function checkApprovalAttached(attachmentFileNames: readonly string[] | null): RcpCheckResult {
  const title = RCP_RULE_TITLES.approval;
  if (attachmentFileNames === null) {
    return { ruleId: 'approval', title, status: 'check', detail: 'The change\'s attachments could not be read — confirm the Director\'s approval email is attached.' };
  }
  const approvalFiles = attachmentFileNames.filter((fileName) => APPROVAL_FILE_PATTERN.test(fileName.trim()));
  return approvalFiles.length > 0
    ? { ruleId: 'approval', title, status: 'pass', detail: `Attached: ${approvalFiles.join(', ')}.` }
    : { ruleId: 'approval', title, status: 'fail', detail: 'No email (.msg / .eml) or PDF is attached — attach the Director\'s approval email.' };
}

/** Rule 4: the justification covers why now, the impact of waiting, and the time-sensitive need. */
export function checkJustification(justification: string): RcpCheckResult {
  const title = RCP_RULE_TITLES.justification;
  if (justification.trim() === '') {
    return { ruleId: 'justification', title, status: 'fail', detail: 'The justification is empty.' };
  }
  const missingParts = JUSTIFICATION_PARTS.filter((part) => !part.pattern.test(justification)).map((part) => part.label);
  return missingParts.length === 0
    ? { ruleId: 'justification', title, status: 'pass', detail: 'It covers why now, the impact of waiting, and the time-sensitive need.' }
    : { ruleId: 'justification', title, status: 'check', detail: `Make sure it explains ${missingParts.join('; ')}.` };
}

/** Weekdays strictly between two calendar days — the business days Change Management has to review. */
function countBusinessDaysBetween(fromDateIso: string, toDateIso: string): number {
  let businessDayCount = 0;
  for (let dayIso = shiftCalendarDay(fromDateIso, 1); dayIso < toDateIso; dayIso = shiftCalendarDay(dayIso, 1)) {
    if (!['Sat', 'Sun'].includes(readWeekday(dayIso))) businessDayCount += 1;
  }
  return businessDayCount;
}

/** When a change went in, as far as ServiceNow records it. Both are absent for a change still being written (New). */
export interface LeadTimeSubmission {
  /** When approval was requested (ServiceNow's "approval set") — the moment Change Management's clock starts. */
  submittedAtUtc?: string | null;
  /** When the change was raised; only a lower bound on when it went in, used when approval-set is blank. */
  raisedAtUtc?: string | null;
}

/** The lead-time verdict measured from one day, in the words that name what that day was. */
function judgeLeadTimeFrom(fromDateIso: string, startDateIso: string, riskLabel: string, fromWords: string): RcpCheckResult {
  const title = RCP_RULE_TITLES.leadTime;
  const businessDays = countBusinessDaysBetween(fromDateIso, startDateIso);
  return businessDays >= LEAD_TIME_BUSINESS_DAYS
    ? { ruleId: 'leadTime', title, status: 'pass', detail: `${riskLabel} risk, ${fromWords} ${businessDays} business days before it starts.` }
    : { ruleId: 'leadTime', title, status: 'fail', detail: `${riskLabel} risk, ${fromWords} only ${businessDays} business days before it starts — ${LEAD_TIME_BUSINESS_DAYS} are needed.` };
}

/**
 * Rule 5: a Moderate or High risk change is submitted at least three business days before it starts. A change already
 * submitted is measured from when it went for approval — measuring an old change from today failed it more each day
 * it waited for its own window (GH #475). Only a change still being written is measured from today.
 */
export function checkLeadTime(input: { riskLabel: string; todayIso: string; plannedStartUtc: string | null } & LeadTimeSubmission): RcpCheckResult {
  const title = RCP_RULE_TITLES.leadTime;
  if (input.riskLabel.trim() === '') {
    return { ruleId: 'leadTime', title, status: 'check', detail: `Risk is not set yet — Moderate and High risk changes need ${LEAD_TIME_BUSINESS_DAYS} business days of review.` };
  }
  if (!EARLY_SUBMISSION_RISK_PATTERN.test(input.riskLabel)) {
    return { ruleId: 'leadTime', title, status: 'pass', detail: `${input.riskLabel} risk — no extra review time required.` };
  }
  if (!input.plannedStartUtc) {
    return { ruleId: 'leadTime', title, status: 'fail', detail: 'The change has no planned start to measure the review time against.' };
  }
  const startDateIso = readCentralTimeParts(input.plannedStartUtc).dateIso;
  if (input.submittedAtUtc) {
    const submittedDateIso = readCentralTimeParts(input.submittedAtUtc).dateIso;
    return judgeLeadTimeFrom(submittedDateIso, startDateIso, input.riskLabel, `sent for approval on ${submittedDateIso},`);
  }
  const fromToday = judgeLeadTimeFrom(input.todayIso, startDateIso, input.riskLabel, 'submitted today,');
  if (fromToday.status === 'pass' || !input.raisedAtUtc) return fromToday;
  const raisedDateIso = readCentralTimeParts(input.raisedAtUtc).dateIso;
  const fromRaised = judgeLeadTimeFrom(raisedDateIso, startDateIso, input.riskLabel, `raised on ${raisedDateIso},`);
  // Raised early enough, but ServiceNow does not say when it went for approval: a person confirms the date.
  return fromRaised.status === 'pass'
    ? { ...fromRaised, status: 'check', detail: `${fromRaised.detail} Confirm it was sent for approval by then.` }
    : fromRaised;
}

// How far ahead to look for an approved night before giving up.
const MAX_WINDOW_SEARCH_DAYS = 60;
// The longest work one night can hold: 7 PM to 5 AM.
const MAX_NIGHT_MINUTES = 10 * 60;
// Central Time is UTC-5 in daylight time and UTC-6 in standard time.
const CENTRAL_UTC_OFFSET_HOURS = [5, 6];

/** The UTC instant of a Central Time wall-clock time on a calendar day, whichever offset is in force. */
export function readCentralDateTimeAsUtc(dateIso: string, hour: number, minute = 0): string {
  const toInstant = (offsetHours: number) =>
    new Date(Date.parse(`${dateIso}T00:00:00Z`) + (hour + offsetHours) * MILLISECONDS_PER_HOUR + minute * MILLISECONDS_PER_MINUTE)
      .toISOString().replace('.000Z', 'Z');
  const matchingInstant = CENTRAL_UTC_OFFSET_HOURS.map(toInstant).find((candidateIso) => {
    const centralParts = readCentralTimeParts(candidateIso);
    return centralParts.dateIso === dateIso && centralParts.hour === hour;
  });
  return matchingInstant ?? toInstant(CENTRAL_UTC_OFFSET_HOURS[0]);
}

/**
 * The next approved window that holds the work: a Friday, Saturday or Sunday night starting 7 PM CT that is
 * still ahead, and — for a Moderate or High change — at least three business days out. Null when the work
 * cannot fit inside one night, or no such night is found within two months.
 */
export function findNextApprovedWindow(input: {
  nowUtc: string;
  durationMinutes: number;
  riskLabel: string;
}): { plannedStartUtc: string; plannedEndUtc: string } | null {
  if (input.durationMinutes <= 0 || input.durationMinutes > MAX_NIGHT_MINUTES) {
    return null;
  }
  const todayIso = readCentralTimeParts(input.nowUtc).dateIso;
  const needsReviewTime = EARLY_SUBMISSION_RISK_PATTERN.test(input.riskLabel);
  for (let dayOffset = 0; dayOffset <= MAX_WINDOW_SEARCH_DAYS; dayOffset += 1) {
    const nightDateIso = shiftCalendarDay(todayIso, dayOffset);
    const plannedStartUtc = readCentralDateTimeAsUtc(nightDateIso, NIGHT_START_HOUR);
    const isAllowedNight = ALLOWED_NIGHT_WEEKDAYS.has(readWeekday(nightDateIso)) && plannedStartUtc > input.nowUtc;
    const hasReviewTime = !needsReviewTime || countBusinessDaysBetween(todayIso, nightDateIso) >= LEAD_TIME_BUSINESS_DAYS;
    if (isAllowedNight && hasReviewTime) {
      const plannedEndUtc = new Date(Date.parse(plannedStartUtc) + input.durationMinutes * MILLISECONDS_PER_MINUTE).toISOString().replace('.000Z', 'Z');
      return { plannedStartUtc, plannedEndUtc };
    }
  }
  return null;
}

/** A planned window in Central Time with its dates — "Fri 2026-10-09 7:30 PM → Sat 2026-10-10 3:00 AM CT". */
export function describeCentralWindow(plannedStartUtc: string | null, plannedEndUtc: string | null): string {
  if (!plannedStartUtc || !plannedEndUtc) {
    return '';
  }
  const describeInstant = (instantIso: string) => {
    const centralParts = readCentralTimeParts(instantIso);
    const [weekday, ...timeParts] = centralParts.label.split(' ');
    return `${weekday} ${centralParts.dateIso} ${timeParts.join(' ')}`;
  };
  return `${describeInstant(plannedStartUtc)} → ${describeInstant(plannedEndUtc)} CT`;
}

/**
 * The Central Time night a window starts on — "Fri" for a Friday 7:30 PM start, and also "Fri" for a 1 AM
 * Saturday start, because that is still Friday night. Null when there is no start yet.
 */
export function readWindowStartWeekday(plannedStartUtc: string | null): string | null {
  if (!plannedStartUtc) {
    return null;
  }
  const startParts = readCentralTimeParts(plannedStartUtc);
  return startParts.hour < NIGHT_END_HOUR ? readWeekday(shiftCalendarDay(startParts.dateIso, -1)) : startParts.weekday;
}

/** True while the RCP rules apply: switched on, and on or before their last day. */
export function isRcpPeriodActive(isEnabled: boolean, todayIso: string): boolean {
  return isEnabled && todayIso <= RCP_LAST_DAY_ISO;
}

/** Today's calendar day in Central Time, the day the rules are judged on. */
export function readCentralTodayIso(now: Date = new Date()): string {
  return readCentralTimeParts(now.toISOString()).dateIso;
}
