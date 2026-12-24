// rcpRules.ts — The RCP rules every Production change must meet in the restricted change period (GH #415).
//
// Change Management's restricted change period adds requirements to Production and Production-impacting changes: an
// approved window, the Director-level Service Owner as Requested By, that Director's email approval attached, a
// justification for changing during the period, and early submission for riskier changes — plus any extra rule added
// later. The dates, the nights, the words and which rules are on are settings (rcpPolicy.ts), so nothing here states
// them. Each rule is pure and judges facts it is handed, so the same checklist serves a new change, an existing one,
// and a sweep of every in-flight change.

import { CENTRAL_TIME_ZONE } from '../../../utils/centralTime.ts';
import { formatMinutes } from '../ctaskDurations.ts';
import type { SnowReference } from '../hooks/useCrgState.ts';
import { describeLastDay, fillLastDay, readRcpPolicy } from './rcpPolicy.ts';
import { RCP_EXTRA_RULE_FIELDS, type RcpExtraRule, type RcpExtraRuleField, type RcpPolicy, type RcpWeekday } from './rcpPolicyTypes.ts';

/** pass = meets the rule; fail = does not; check = a person must confirm what Toolbox cannot read. */
export type RcpCheckStatus = 'pass' | 'fail' | 'check';

/** The rules every install starts with; each can be switched off. */
export type RcpBuiltInRuleId = 'window' | 'director' | 'approval' | 'justification' | 'leadTime';

/** One rule's verdict, in words a change owner can act on. */
export interface RcpCheckResult {
  /** One of the built-in rules, or "extra-1", "extra-2"… for a rule added in the settings. */
  ruleId: RcpBuiltInRuleId | `extra-${number}`;
  title: string;
  status: RcpCheckStatus;
  detail: string;
}

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_HOUR = 3_600_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
// A word this short ("rcp") must stand alone; a longer one also matches inside a word, so "regulat" finds "regulatory".
const WHOLE_WORD_MAX_LENGTH = 3;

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

/** "7 PM", "5:30 AM" for a time held as "19:00", "05:30". */
function formatClockTime(time: string): string {
  return formatMinuteOfDay(readMinuteOfDay(time)).replace(':00', '');
}

/** Minutes since midnight for "19:00". */
function readMinuteOfDay(time: string): number {
  const [hour, minute] = time.split(':').map(Number);
  return hour * MINUTES_PER_HOUR + minute;
}

/** "7:00 PM" for a number of minutes since midnight. */
function formatMinuteOfDay(minuteOfDay: number): string {
  const hour = Math.floor(minuteOfDay / MINUTES_PER_HOUR);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minuteOfDay % MINUTES_PER_HOUR).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/** "a, b or c" — a list as a sentence says it. */
function joinWithWord(words: readonly string[], joiningWord: 'and' | 'or'): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${joiningWord} ${words[words.length - 1]}`;
}

const listRiskLevels = (policy: RcpPolicy, joiningWord: 'and' | 'or') => joinWithWord(policy.leadTime.riskLevels, joiningWord);
const listFileTypes = (policy: RcpPolicy) => joinWithWord(policy.approval.fileTypes.map((fileType) => `.${fileType}`), 'or');

/**
 * The rules that are on, in plain words, built from the same settings the checks use — so the explanation always
 * states the nights, hours and lead time that are actually enforced.
 */
export function describeRcpRules(policy: RcpPolicy = readRcpPolicy()): RcpRuleDescription[] {
  const { nights, startTime, endTime } = policy.window;
  const builtInRules: Array<RcpRuleDescription & { isOn: boolean }> = [
    { isOn: policy.window.isOn, title: RCP_RULE_TITLES.window, passesWhen: `Work starts on a ${nights.join(', ')} ${readNightNoun(policy)} (${formatClockTime(startTime)} to ${formatClockTime(endTime)} Central), ends inside that ${readNightNoun(policy)}, and the task estimates for implementation, validation and backout fit in the window.` },
    { isOn: policy.director.isOn, title: RCP_RULE_TITLES.director, passesWhen: "Requested By is the Director-level Service Owner of the change's configuration item." },
    { isOn: policy.approval.isOn, title: RCP_RULE_TITLES.approval, passesWhen: `The Director's approval is attached as a file (${listFileTypes(policy)}).` },
    { isOn: policy.justification.isOn, title: RCP_RULE_TITLES.justification, passesWhen: `The justification explains ${readJustificationPoints(policy).map((point) => point.label).join('; ')}.` },
    { isOn: policy.leadTime.isOn, title: RCP_RULE_TITLES.leadTime, passesWhen: `A ${listRiskLevels(policy, 'or')} risk change is submitted at least ${policy.leadTime.businessDays} business days before it starts.` },
  ];
  return [...builtInRules, ...policy.extraRules.map((rule) => ({ isOn: rule.isOn, title: rule.title, passesWhen: rule.instruction }))]
    .filter((rule) => rule.isOn)
    .map(({ title, passesWhen }) => ({ title, passesWhen: fillLastDay(passesWhen, policy) }));
}

/** The Central Time calendar facts of one instant. */
interface CentralTimeParts {
  dateIso: string;
  weekday: string;
  hour: number;
  minuteOfDay: number;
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
  const minuteOfDay = hour * MINUTES_PER_HOUR + minute;
  return {
    dateIso: `${partValue('year')}-${partValue('month')}-${partValue('day')}`,
    weekday: partValue('weekday'),
    hour,
    minuteOfDay,
    label: `${partValue('weekday')} ${formatMinuteOfDay(minuteOfDay)}`,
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

/** The allowed hours as minutes of the day; `isOvernight` when they run past midnight into the next morning. */
function readAllowedHours(policy: RcpPolicy): { startMinute: number; endMinute: number; isOvernight: boolean } {
  const startMinute = readMinuteOfDay(policy.window.startTime);
  const endMinute = readMinuteOfDay(policy.window.endTime);
  return { startMinute, endMinute, isOvernight: endMinute <= startMinute };
}

/** What one allowed stretch is called: a "night" when it runs past midnight, else a "day". */
function readNightNoun(policy: RcpPolicy): 'night' | 'day' {
  return readAllowedHours(policy).isOvernight ? 'night' : 'day';
}

/** The day an instant's night began: after midnight but before the hours end, it is still the evening before's night. */
function readNightDateIso(instant: CentralTimeParts, policy: RcpPolicy): string {
  const { startMinute, endMinute, isOvernight } = readAllowedHours(policy);
  const isAfterMidnight = isOvernight && instant.minuteOfDay < startMinute && instant.minuteOfDay < endMinute;
  return isAfterMidnight ? shiftCalendarDay(instant.dateIso, -1) : instant.dateIso;
}

/** Why a planned window breaks the night rule, or null when it sits inside one allowed night. */
function findNightRuleBreach(start: CentralTimeParts, end: CentralTimeParts, policy: RcpPolicy): string | null {
  const { startMinute, endMinute, isOvernight } = readAllowedHours(policy);
  const isStartInHours = isOvernight
    ? start.minuteOfDay >= startMinute || start.minuteOfDay < endMinute
    : start.minuteOfDay >= startMinute && start.minuteOfDay < endMinute;
  if (!isStartInHours) {
    return isOvernight
      ? `It starts ${start.label} CT — no work is allowed between ${formatMinuteOfDay(endMinute)} and ${formatMinuteOfDay(startMinute)} CT.`
      : `It starts ${start.label} CT — work is only allowed between ${formatMinuteOfDay(startMinute)} and ${formatMinuteOfDay(endMinute)} CT.`;
  }
  const nightDateIso = readNightDateIso(start, policy);
  const nightWeekday = readWeekday(nightDateIso);
  if (!policy.window.nights.includes(nightWeekday as RcpWeekday)) {
    const nightNoun = readNightNoun(policy);
    return `It runs on ${nightWeekday} ${nightNoun} — implementations are only allowed on ${joinWithWord(policy.window.nights, 'or')} ${nightNoun}.`;
  }
  const closingDateIso = isOvernight ? shiftCalendarDay(nightDateIso, 1) : nightDateIso;
  const isEndInTime = end.dateIso < closingDateIso || (end.dateIso === closingDateIso && end.minuteOfDay <= endMinute);
  return isEndInTime ? null : `It ends ${end.label} CT — the window must close by ${formatMinuteOfDay(endMinute)} CT.`;
}

/**
 * Rule 1: the planned window sits inside one allowed night, and
 * implementation, validation and backout together fit inside it.
 */
export function checkImplementationWindow(input: {
  plannedStartUtc: string | null;
  plannedEndUtc: string | null;
  totalEstimateMinutes: number | null;
}, policy: RcpPolicy = readRcpPolicy()): RcpCheckResult {
  const title = RCP_RULE_TITLES.window;
  if (!input.plannedStartUtc || !input.plannedEndUtc) {
    return { ruleId: 'window', title, status: 'fail', detail: 'The change has no planned start and end to check.' };
  }
  const start = readCentralTimeParts(input.plannedStartUtc);
  const end = readCentralTimeParts(input.plannedEndUtc);
  const windowMinutes = Math.round((Date.parse(input.plannedEndUtc) - Date.parse(input.plannedStartUtc)) / MILLISECONDS_PER_MINUTE);
  const windowText = `${start.label} → ${end.label} CT (${formatMinutes(Math.max(windowMinutes, 0))})`;
  const breach = windowMinutes <= 0 ? 'It ends before it starts.' : findNightRuleBreach(start, end, policy);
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

/** Rule 3: the Director's email approval is attached, as one of the file types that count. */
export function checkApprovalAttached(attachmentFileNames: readonly string[] | null, policy: RcpPolicy = readRcpPolicy()): RcpCheckResult {
  const title = RCP_RULE_TITLES.approval;
  if (attachmentFileNames === null) {
    return { ruleId: 'approval', title, status: 'check', detail: 'The change\'s attachments could not be read — confirm the Director\'s approval email is attached.' };
  }
  const approvalFiles = attachmentFileNames.filter((fileName) => policy.approval.fileTypes.some((fileType) => fileName.trim().toLowerCase().endsWith(`.${fileType}`)));
  return approvalFiles.length > 0
    ? { ruleId: 'approval', title, status: 'pass', detail: `Attached: ${approvalFiles.join(', ')}.` }
    : { ruleId: 'approval', title, status: 'fail', detail: `No approval file (${listFileTypes(policy)}) is attached — attach the Director's approval email.` };
}

/** What the justification must cover, with the last day worded into it. */
export function readJustificationPoints(policy: RcpPolicy = readRcpPolicy()) {
  return policy.justification.points.map((point) => ({
    label: fillLastDay(point.label, policy), words: point.words.map((word) => fillLastDay(word, policy)),
  }));
}

/** True when a text holds any of the words, whatever their case. */
function mentionsAnyWord(text: string, words: readonly string[]): boolean {
  const lowerText = text.toLowerCase();
  return words.some((word) => {
    const lowerWord = word.toLowerCase();
    if (lowerWord.length > WHOLE_WORD_MAX_LENGTH) return lowerText.includes(lowerWord);
    return lowerText.split(/[^\p{L}\p{N}]+/u).includes(lowerWord);
  });
}

/** Rule 4: the justification covers every point the rules ask for (why now, the impact of waiting, the need). */
export function checkJustification(justification: string, policy: RcpPolicy = readRcpPolicy()): RcpCheckResult {
  const title = RCP_RULE_TITLES.justification;
  if (justification.trim() === '') {
    return { ruleId: 'justification', title, status: 'fail', detail: 'The justification is empty.' };
  }
  const points = readJustificationPoints(policy);
  const missingLabels = points.filter((point) => !mentionsAnyWord(justification, point.words)).map((point) => point.label);
  return missingLabels.length === 0
    ? { ruleId: 'justification', title, status: 'pass', detail: `It covers ${points.map((point) => point.label).join('; ')}.` }
    : { ruleId: 'justification', title, status: 'check', detail: `Make sure it explains ${missingLabels.join('; ')}.` };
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

/** True when a risk level is one that needs Change Management's extra review time. */
function needsReviewTime(riskLabel: string, policy: RcpPolicy): boolean {
  return policy.leadTime.riskLevels.some((riskLevel) => riskLabel.toLowerCase().includes(riskLevel.toLowerCase()));
}

/** The lead-time verdict measured from one day, in the words that name what that day was. */
function judgeLeadTimeFrom(fromDateIso: string, startDateIso: string, riskLabel: string, fromWords: string, neededDays: number): RcpCheckResult {
  const title = RCP_RULE_TITLES.leadTime;
  const businessDays = countBusinessDaysBetween(fromDateIso, startDateIso);
  return businessDays >= neededDays
    ? { ruleId: 'leadTime', title, status: 'pass', detail: `${riskLabel} risk, ${fromWords} ${businessDays} business days before it starts.` }
    : { ruleId: 'leadTime', title, status: 'fail', detail: `${riskLabel} risk, ${fromWords} only ${businessDays} business days before it starts — ${neededDays} are needed.` };
}

/**
 * Rule 5: a change at one of the risk levels that need review is submitted enough business days before it starts. A change already
 * submitted is measured from when it went for approval — measuring an old change from today failed it more each day
 * it waited for its own window (GH #475). Only a change still being written is measured from today.
 */
export function checkLeadTime(input: { riskLabel: string; todayIso: string; plannedStartUtc: string | null } & LeadTimeSubmission, policy: RcpPolicy = readRcpPolicy()): RcpCheckResult {
  const neededDays = policy.leadTime.businessDays;
  const title = RCP_RULE_TITLES.leadTime;
  if (input.riskLabel.trim() === '') {
    return { ruleId: 'leadTime', title, status: 'check', detail: `Risk is not set yet — ${listRiskLevels(policy, 'and')} risk changes need ${neededDays} business days of review.` };
  }
  if (!needsReviewTime(input.riskLabel, policy)) {
    return { ruleId: 'leadTime', title, status: 'pass', detail: `${input.riskLabel} risk — no extra review time required.` };
  }
  if (!input.plannedStartUtc) {
    return { ruleId: 'leadTime', title, status: 'fail', detail: 'The change has no planned start to measure the review time against.' };
  }
  const startDateIso = readCentralTimeParts(input.plannedStartUtc).dateIso;
  if (input.submittedAtUtc) {
    const submittedDateIso = readCentralTimeParts(input.submittedAtUtc).dateIso;
    return judgeLeadTimeFrom(submittedDateIso, startDateIso, input.riskLabel, `sent for approval on ${submittedDateIso},`, neededDays);
  }
  const fromToday = judgeLeadTimeFrom(input.todayIso, startDateIso, input.riskLabel, 'submitted today,', neededDays);
  if (fromToday.status === 'pass' || !input.raisedAtUtc) return fromToday;
  const raisedDateIso = readCentralTimeParts(input.raisedAtUtc).dateIso;
  const fromRaised = judgeLeadTimeFrom(raisedDateIso, startDateIso, input.riskLabel, `raised on ${raisedDateIso},`, neededDays);
  // Raised early enough, but ServiceNow does not say when it went for approval: a person confirms the date.
  return fromRaised.status === 'pass'
    ? { ...fromRaised, status: 'check', detail: `${fromRaised.detail} Confirm it was sent for approval by then.` }
    : fromRaised;
}

// ── Extra rules ──

/** The change's texts an extra rule can read; one that was not read is left out, so its rule asks a person instead. */
export type RcpRuleTexts = Partial<Record<RcpExtraRuleField, string>>;

/** One rule added in the settings: judged from its words, or handed to a person when the app cannot check it. */
function checkExtraRule(rule: RcpExtraRule, ruleIndex: number, texts: RcpRuleTexts, policy: RcpPolicy): RcpCheckResult {
  const instruction = fillLastDay(rule.instruction, policy);
  const verdict = { ruleId: `extra-${ruleIndex + 1}` as const, title: rule.title };
  const fieldText = rule.field === null ? undefined : texts[rule.field];
  if (rule.field === null || fieldText === undefined) return { ...verdict, status: 'check', detail: `Confirm: ${instruction}` };
  const fieldLabel = RCP_EXTRA_RULE_FIELDS[rule.field];
  if (fieldText.trim() === '') return { ...verdict, status: 'fail', detail: `${fieldLabel} is empty. ${instruction}` };
  return mentionsAnyWord(fieldText, rule.words.map((word) => fillLastDay(word, policy)))
    ? { ...verdict, status: 'pass', detail: `${fieldLabel} covers it.` }
    : { ...verdict, status: 'check', detail: `${fieldLabel} does not seem to cover this: ${instruction}` };
}

/** Every rule that is on: the built-in verdicts whose rule is on, then the extra rules, in the order they were added. */
export function completeRcpChecklist(builtInResults: readonly RcpCheckResult[], texts: RcpRuleTexts, policy: RcpPolicy = readRcpPolicy()): RcpCheckResult[] {
  return [
    ...builtInResults.filter((result) => policy[result.ruleId as RcpBuiltInRuleId].isOn),
    ...policy.extraRules.flatMap((rule, ruleIndex) => (rule.isOn ? [checkExtraRule(rule, ruleIndex, texts, policy)] : [])),
  ];
}

// ── The next allowed night ──

// How far ahead to look for an approved night before giving up.
const MAX_WINDOW_SEARCH_DAYS = 60;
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
 * The next approved window that holds the work: an allowed night that is still ahead and — for a risk level that needs
 * review time — enough business days out. Null when the work
 * cannot fit inside one night, or no such night is found within two months.
 */
export function findNextApprovedWindow(input: {
  nowUtc: string;
  durationMinutes: number;
  riskLabel: string;
}, policy: RcpPolicy = readRcpPolicy()): { plannedStartUtc: string; plannedEndUtc: string } | null {
  const { startMinute, endMinute, isOvernight } = readAllowedHours(policy);
  const nightMinutes = endMinute - startMinute + (isOvernight ? MINUTES_PER_DAY : 0);
  if (input.durationMinutes <= 0 || input.durationMinutes > nightMinutes) {
    return null;
  }
  const todayIso = readCentralTimeParts(input.nowUtc).dateIso;
  const isReviewTimeNeeded = policy.leadTime.isOn && needsReviewTime(input.riskLabel, policy);
  for (let dayOffset = 0; dayOffset <= MAX_WINDOW_SEARCH_DAYS; dayOffset += 1) {
    const nightDateIso = shiftCalendarDay(todayIso, dayOffset);
    const plannedStartUtc = readCentralDateTimeAsUtc(nightDateIso, Math.floor(startMinute / MINUTES_PER_HOUR), startMinute % MINUTES_PER_HOUR);
    const isAllowedNight = policy.window.nights.includes(readWeekday(nightDateIso) as RcpWeekday) && plannedStartUtc > input.nowUtc;
    const hasReviewTime = !isReviewTimeNeeded || countBusinessDaysBetween(todayIso, nightDateIso) >= policy.leadTime.businessDays;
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
export function readWindowStartWeekday(plannedStartUtc: string | null, policy: RcpPolicy = readRcpPolicy()): string | null {
  if (!plannedStartUtc) {
    return null;
  }
  return readWeekday(readNightDateIso(readCentralTimeParts(plannedStartUtc), policy));
}

/** True until the restricted period is over: switched on, and on or before its last day. */
export function isRcpPeriodOpen(isEnabled: boolean, todayIso: string, policy: RcpPolicy = readRcpPolicy()): boolean {
  return isEnabled && todayIso <= policy.lastDayIso;
}

/**
 * True while the RCP rules apply to a change: the period is not over, and it has begun — or the change is planned to
 * start once it has, so a change raised ahead of a freeze is told about it in time to move.
 */
export function isRcpPeriodActive(isEnabled: boolean, todayIso: string, plannedStartUtc: string | null = null, policy: RcpPolicy = readRcpPolicy()): boolean {
  if (!isRcpPeriodOpen(isEnabled, todayIso, policy)) return false;
  const latestDayIso = plannedStartUtc ? readCentralTimeParts(plannedStartUtc).dateIso : todayIso;
  return todayIso >= policy.firstDayIso || latestDayIso >= policy.firstDayIso;
}

/** When the rules apply, in words: "Nov 1, 2026 to Jan 19, 2027", or "until Jan 19, 2027" with no first day set. */
export function describeRcpPeriod(policy: RcpPolicy = readRcpPolicy()): string {
  const lastDay = describeLastDay(policy).medium;
  if (policy.firstDayIso === '') return `until ${lastDay}`;
  return `${describeLastDay({ lastDayIso: policy.firstDayIso, lastDayEndTime: '' }).medium} to ${lastDay}`;
}

/** Today's calendar day in Central Time, the day the rules are judged on. */
export function readCentralTodayIso(now: Date = new Date()): string {
  return readCentralTimeParts(now.toISOString()).dateIso;
}
