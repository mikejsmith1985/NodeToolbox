// rcpPolicyTypes.ts — The shape of the restricted change period's settings, shared by the checks, the email and the editor.

/** The weekdays in the short form the dates are read in, in week order. */
export const RCP_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type RcpWeekday = typeof RCP_WEEKDAYS[number];

/** The change's text fields an extra rule can read, with the name each has on the change form. */
export const RCP_EXTRA_RULE_FIELDS = {
  shortDescription: 'Title',
  description: 'Description',
  justification: 'Justification',
  riskImpactAnalysis: 'Risk and impact',
  implementationPlan: 'Implementation plan',
  testPlan: 'Test plan',
  backoutPlan: 'Backout plan',
} as const;
export type RcpExtraRuleField = keyof typeof RCP_EXTRA_RULE_FIELDS;

/** One thing a text must cover, recognised by any of the words people use for it. */
export interface RcpTextPoint {
  label: string;
  words: string[];
}

/** A rule beyond the five built in: words a field must mention, or — with no field — something a person confirms. */
export interface RcpExtraRule {
  title: string;
  isOn: boolean;
  /** The field to read; null when the app cannot check the rule and a person confirms it. */
  field: RcpExtraRuleField | null;
  words: string[];
  /** What the rule asks for, in plain words. */
  instruction: string;
}

/** Every restricted-change-period setting. */
export interface RcpPolicy {
  /** The switch for the whole set of rules. */
  isEnabled: boolean;
  /** First and last day the rules apply (YYYY-MM-DD); a blank first day means they already apply. */
  firstDayIso: string;
  lastDayIso: string;
  /** When the period ends on its last day (HH:MM, Central Time); only worded in the email. Blank for none. */
  lastDayEndTime: string;
  window: { isOn: boolean; nights: RcpWeekday[]; startTime: string; endTime: string };
  director: { isOn: boolean };
  approval: { isOn: boolean; fileTypes: string[] };
  justification: { isOn: boolean; points: RcpTextPoint[] };
  leadTime: { isOn: boolean; businessDays: number; riskLevels: string[] };
  extraRules: RcpExtraRule[];
  email: { template: string; otherNightQuestions: string; processOwnerName: string };
}
