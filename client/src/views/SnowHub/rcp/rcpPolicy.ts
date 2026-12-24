// rcpPolicy.ts — The restricted change period's settings: its dates, which rules are on, what each rule asks for, and the
// approval email's wording. Everything that used to be fixed in code, kept where a user can change it.
//
// Change Management sets these rules and can change them at any time, so they are data: the checks (rcpRules.ts), the
// approval email (rcpApprovalEmail.ts) and the review guide all read them from here. The version built into the app is
// BUILT_IN_RCP_POLICY. Changed settings are saved in this browser as the same plain text that Copilot writes and
// teammates share (rcpPolicyText.ts), so there is one format and one reader. The NEWEST wins: a later app version whose
// built-in rules are newer replaces settings saved earlier, so nobody is left on old rules after an update.

import { BUILT_IN_EMAIL_TEMPLATE, BUILT_IN_OTHER_NIGHT_QUESTIONS } from './rcpEmailTemplate.ts';
import { applyRcpPolicyText, writeRcpPolicyText } from './rcpPolicyText.ts';
import type { RcpPolicy } from './rcpPolicyTypes.ts';

/** The day the built-in rules below were last changed. Move it forward with every change to them, so that they win. */
export const BUILT_IN_RCP_POLICY_DATE_ISO = '2026-12-24T00:00:00.000Z';

/** The rules this version of the app ships with (Change Management's rules through 19 Jan 2027, GH #415). */
export const BUILT_IN_RCP_POLICY: RcpPolicy = {
  isEnabled: true,
  firstDayIso: '',
  lastDayIso: '2027-01-19',
  lastDayEndTime: '19:00',
  window: { isOn: true, nights: ['Fri', 'Sat', 'Sun'], startTime: '19:00', endTime: '05:00' },
  director: { isOn: true },
  approval: { isOn: true, fileTypes: ['msg', 'eml', 'pdf'] },
  justification: {
    isOn: true,
    points: [
      {
        label: 'why it must happen during RCP',
        words: ['rcp', 'restricted change', 'freeze', 'during the holiday', 'during holiday', 'during the period', 'during period', 'cannot wait',
          'must deploy', 'must implement', 'must happen', 'must occur', 'must be deploy', 'must be implement'],
      },
      { label: 'the impact of waiting until after {{last day short}}', words: ['delay', 'after {{last month short}}', 'until {{last month short}}', 'postpon', 'wait', 'defer'] },
      {
        label: 'the time-sensitive business or operational need',
        words: ['deadline', 'time sensitive', 'time-sensitive', 'urgent', 'regulat', 'complian', 'by oct', 'by nov', 'by dec', 'by jan', 'member',
          'customer', 'revenue', 'outage'],
      },
    ],
  },
  leadTime: { isOn: true, businessDays: 3, riskLevels: ['Moderate', 'High'] },
  extraRules: [],
  email: { template: BUILT_IN_EMAIL_TEMPLATE, otherNightQuestions: BUILT_IN_OTHER_NIGHT_QUESTIONS, processOwnerName: '' },
};

// ── Saving and reading ──

const RCP_POLICY_STORAGE_KEY = 'tbxRcpPolicy';
// Where the on/off switch and the Change Process Owner were kept before the settings became one record. Still read, so a
// browser that switched the rules off keeps them off.
const EARLIER_ENABLED_STORAGE_KEY = 'tbxRcpRulesEnabled';
const EARLIER_PROCESS_OWNER_STORAGE_KEY = 'tbxRcpProcessOwnerName';

/** The settings in force, and when they were changed in this browser (null for the built-in ones). */
export interface RcpPolicyInForce {
  policy: RcpPolicy;
  savedAtIso: string | null;
}

// The checks read the settings many times while a screen draws, so the last text read is kept with its answer.
let lastRead: { storedText: string; policyInForce: RcpPolicyInForce | null } | null = null;

/** The saved settings, or null when there are none, they are damaged, or the built-in rules are newer. */
function readSavedPolicy(storedText: string): RcpPolicyInForce | null {
  try {
    const { savedAtIso, text } = JSON.parse(storedText) as { savedAtIso?: unknown; text?: unknown };
    if (typeof savedAtIso !== 'string' || typeof text !== 'string' || savedAtIso < BUILT_IN_RCP_POLICY_DATE_ISO) return null;
    return { policy: applyRcpPolicyText(text, BUILT_IN_RCP_POLICY).policy, savedAtIso };
  } catch {
    return null;
  }
}

/** The built-in rules, with a switch or name set before the settings became one record. */
function readBuiltInPolicy(storage: Storage): RcpPolicy {
  return {
    ...BUILT_IN_RCP_POLICY,
    isEnabled: storage.getItem(EARLIER_ENABLED_STORAGE_KEY) !== 'false',
    email: { ...BUILT_IN_RCP_POLICY.email, processOwnerName: storage.getItem(EARLIER_PROCESS_OWNER_STORAGE_KEY)?.trim() ?? '' },
  };
}

/** The settings in force in this browser and where they came from. Never throws: a refused storage means the built-in rules. */
export function readRcpPolicyInForce(storage: Storage = window.localStorage): RcpPolicyInForce {
  try {
    const storedText = storage.getItem(RCP_POLICY_STORAGE_KEY);
    if (storedText !== null) {
      if (lastRead?.storedText !== storedText) lastRead = { storedText, policyInForce: readSavedPolicy(storedText) };
      if (lastRead.policyInForce !== null) return lastRead.policyInForce;
    }
    return { policy: readBuiltInPolicy(storage), savedAtIso: null };
  } catch {
    return { policy: BUILT_IN_RCP_POLICY, savedAtIso: null };
  }
}

/** The settings in force in this browser. */
export function readRcpPolicy(storage: Storage = window.localStorage): RcpPolicy {
  return readRcpPolicyInForce(storage).policy;
}

/** Saves changed settings in this browser. Throws when the browser refuses, so a screen never says "saved" when it is not. */
export function saveRcpPolicy(policy: RcpPolicy, storage: Storage = window.localStorage, now: Date = new Date()): void {
  storage.setItem(RCP_POLICY_STORAGE_KEY, JSON.stringify({ savedAtIso: now.toISOString(), text: writeRcpPolicyText(policy) }));
}

/** Forgets every change made in this browser, so the built-in rules apply again. */
export function resetRcpPolicy(storage: Storage = window.localStorage): void {
  [RCP_POLICY_STORAGE_KEY, EARLIER_ENABLED_STORAGE_KEY, EARLIER_PROCESS_OWNER_STORAGE_KEY].forEach((storageKey) => storage.removeItem(storageKey));
}

// ── Wording the last day ──

/** The last day written with a given month style: "January 19, 2027". */
function formatDay(dateIso: string, options: Intl.DateTimeFormatOptions): string {
  const instant = new Date(`${dateIso}T00:00:00Z`);
  return Number.isNaN(instant.getTime()) ? dateIso : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(instant);
}

/** "7:00 p.m." for "19:00", the way the approval email writes a time. */
function formatEmailTime(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'p.m.' : 'a.m.'}`;
}

/** The last day in the forms the rules, prompts and email use. */
export function describeLastDay(policy: Pick<RcpPolicy, 'lastDayIso' | 'lastDayEndTime'>) {
  const longDay = formatDay(policy.lastDayIso, { month: 'long', day: 'numeric', year: 'numeric' });
  return {
    long: longDay,
    medium: formatDay(policy.lastDayIso, { month: 'short', day: 'numeric', year: 'numeric' }),
    short: formatDay(policy.lastDayIso, { month: 'short', day: 'numeric' }),
    monthShort: formatDay(policy.lastDayIso, { month: 'short' }),
    withTime: policy.lastDayEndTime ? `${longDay}, at ${formatEmailTime(policy.lastDayEndTime)} Central Time` : longDay,
  };
}

/** A rule's text with its last-day placeholders filled in, so wording follows the dates when they change. */
export function fillLastDay(text: string, policy: RcpPolicy): string {
  const lastDay = describeLastDay(policy);
  return text
    .replaceAll('{{last day short}}', lastDay.short)
    .replaceAll('{{last month short}}', lastDay.monthShort)
    .replaceAll('{{last day}}', lastDay.long)
    .replaceAll('{{period end}}', lastDay.withTime);
}
