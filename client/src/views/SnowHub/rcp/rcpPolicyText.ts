// rcpPolicyText.ts — The restricted-change-period settings as plain text, and back.
//
// One format does three jobs: it is what Copilot writes when Change Management publishes new rules, what a user sends a
// teammate, and what this browser saves. It is labelled lines under "=== NAME ===" headings rather than JSON, because
// people paste it through chats and email, and because an assistant's reply often gains bold marks, bullets or curly
// quotes that would break JSON. Reading is forgiving about looks and strict about values: a section left out keeps
// what was there, and a line that cannot be used is reported in words, never quietly dropped.

import { stripCodeFences } from '../chgFormula/assistantReplyText.ts';
import { listUsedPlaceholders, REQUIRED_EMAIL_PLACEHOLDERS } from './rcpEmailTemplate.ts';
import {
  RCP_EXTRA_RULE_FIELDS, RCP_WEEKDAYS, type RcpExtraRule, type RcpExtraRuleField, type RcpPolicy, type RcpTextPoint, type RcpWeekday,
} from './rcpPolicyTypes.ts';

/** The section headings, in the order they are written. */
export const RCP_POLICY_SECTIONS = {
  period: 'PERIOD',
  window: 'RULE: WINDOW',
  director: 'RULE: REQUESTED BY',
  approval: 'RULE: APPROVAL',
  justification: 'RULE: JUSTIFICATION',
  leadTime: 'RULE: SUBMITTED EARLY',
  extraRule: 'EXTRA RULE',
  email: 'EMAIL',
  emailQuestions: 'EMAIL OTHER NIGHT QUESTIONS',
  end: 'END',
} as const;
type SectionId = keyof typeof RCP_POLICY_SECTIONS;

const NONE_WORD = 'none';
const NO_FIELD_WORD = 'person confirms';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const MAX_LEAD_TIME_DAYS = 60;

// ── Writing ──

const writeSwitch = (isOn: boolean) => (isOn ? 'Yes' : 'No');
const writeHeading = (sectionId: SectionId) => `=== ${RCP_POLICY_SECTIONS[sectionId]} ===`;

function writeExtraRule(rule: RcpExtraRule): string[] {
  return [
    writeHeading('extraRule'),
    `Title: ${rule.title}`,
    `On: ${writeSwitch(rule.isOn)}`,
    `Field: ${rule.field === null ? NO_FIELD_WORD : RCP_EXTRA_RULE_FIELDS[rule.field]}`,
    `Words: ${rule.words.join(', ') || NONE_WORD}`,
    `What it asks for: ${rule.instruction}`,
    '',
  ];
}

/** Every setting as text, whole: reading it back gives the same settings. */
export function writeRcpPolicyText(policy: RcpPolicy): string {
  return [
    writeHeading('period'),
    `On: ${writeSwitch(policy.isEnabled)}`,
    `First day: ${policy.firstDayIso || NONE_WORD}`,
    `Last day: ${policy.lastDayIso}`,
    `Ends at: ${policy.lastDayEndTime || NONE_WORD}`,
    '',
    writeHeading('window'),
    `On: ${writeSwitch(policy.window.isOn)}`,
    `Nights: ${policy.window.nights.join(', ')}`,
    `From: ${policy.window.startTime}`,
    `To: ${policy.window.endTime}`,
    '',
    writeHeading('director'),
    `On: ${writeSwitch(policy.director.isOn)}`,
    '',
    writeHeading('approval'),
    `On: ${writeSwitch(policy.approval.isOn)}`,
    `File types: ${policy.approval.fileTypes.join(', ')}`,
    '',
    writeHeading('justification'),
    `On: ${writeSwitch(policy.justification.isOn)}`,
    ...policy.justification.points.map((point) => `Point: ${point.label.replaceAll('|', '/')} | ${point.words.join(', ')}`),
    '',
    writeHeading('leadTime'),
    `On: ${writeSwitch(policy.leadTime.isOn)}`,
    `Business days: ${policy.leadTime.businessDays}`,
    `Risk levels: ${policy.leadTime.riskLevels.join(', ')}`,
    '',
    ...(policy.extraRules.length > 0 ? policy.extraRules.flatMap(writeExtraRule) : [writeHeading('extraRule'), `Title: ${NONE_WORD}`, '']),
    writeHeading('email'),
    `Process owner: ${policy.email.processOwnerName || NONE_WORD}`,
    policy.email.template,
    '',
    writeHeading('emailQuestions'),
    policy.email.otherNightQuestions || NONE_WORD,
    '',
    writeHeading('end'),
  ].join('\n');
}

// ── Reading ──

/** What was read: the settings with the text's values put in, whether it held any, and each line that could not be used. */
export interface RcpPolicyTextReading {
  policy: RcpPolicy;
  hasSettings: boolean;
  problems: string[];
}

/** One section as found in the text. */
interface TextSection {
  sectionId: SectionId;
  lines: string[];
}

const HEADING_PATTERN = /^\W*={3,}\s*(.+?)\s*={3,}\W*$/;
const SECTION_ID_BY_HEADING = new Map<string, SectionId>(Object.entries(RCP_POLICY_SECTIONS).map(([sectionId, heading]) => [heading, sectionId as SectionId]));
// A bullet or bold mark an assistant puts in front of a label: "- **On:** Yes".
const LABEL_DECORATION_PATTERN = /^\s*(?:[-*•]\s+)?/;
const isBlankWord = (text: string) => text.trim() === '' || text.trim().toLowerCase() === NONE_WORD;

/** Splits the text at its headings. Anything before the first heading, or after END, is the assistant's own talk. */
function splitSections(text: string, problems: string[]): TextSection[] {
  const sections: TextSection[] = [];
  let currentSection: TextSection | null = null;
  let isEndFound = false;
  for (const line of text.split(/\r?\n/)) {
    const headingMatch = HEADING_PATTERN.exec(line);
    if (headingMatch === null) {
      currentSection?.lines.push(line);
      continue;
    }
    const heading = headingMatch[1].replace(/\*/g, '').toUpperCase();
    const sectionId = SECTION_ID_BY_HEADING.get(heading);
    if (sectionId === 'end') {
      isEndFound = true;
      break;
    }
    if (sectionId === undefined) problems.push(`The part headed "${headingMatch[1]}" is not one the rules have, so it was left out.`);
    currentSection = sectionId === undefined ? null : { sectionId, lines: [] };
    if (currentSection !== null) sections.push(currentSection);
  }
  if (sections.length > 0 && !isEndFound) {
    problems.push(`The text stops before "${writeHeading('end')}", so its last part may be cut short or hold extra words. Check it before you save.`);
  }
  return sections;
}

/** Reads one section's "Label: value" lines, handing each to its reader and reporting any that cannot be used. */
function readLabelledLines(section: TextSection, readers: Readonly<Record<string, (value: string) => boolean>>, problems: string[]): void {
  for (const rawLine of section.lines) {
    const line = rawLine.replace(/\*\*/g, '').replace(LABEL_DECORATION_PATTERN, '').trim();
    if (line === '') continue;
    const separatorIndex = line.indexOf(':');
    const readValue = separatorIndex === -1 ? undefined : readers[line.slice(0, separatorIndex).trim().toLowerCase()];
    if (readValue === undefined || !readValue(line.slice(separatorIndex + 1).trim())) {
      problems.push(`${RCP_POLICY_SECTIONS[section.sectionId]}: "${line}" could not be used, so what was there before is kept.`);
    }
  }
}

function readSwitch(value: string, onRead: (isOn: boolean) => void): boolean {
  if (!/^(yes|no|on|off)\b/i.test(value)) return false;
  onRead(/^(yes|on)\b/i.test(value));
  return true;
}

/** True when the text is a real calendar day, not just the right shape ("2027-02-30" is not). */
export function isCalendarDay(dateIso: string): boolean {
  if (!DATE_PATTERN.test(dateIso)) return false;
  const instant = new Date(`${dateIso}T00:00:00Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(dateIso);
}

function readDay(value: string, canBeBlank: boolean, onRead: (dateIso: string) => void): boolean {
  if (canBeBlank && isBlankWord(value)) { onRead(''); return true; }
  if (!isCalendarDay(value)) return false;
  onRead(value);
  return true;
}

function readTime(value: string, canBeBlank: boolean, onRead: (time: string) => void): boolean {
  if (canBeBlank && isBlankWord(value)) { onRead(''); return true; }
  const timeMatch = TIME_PATTERN.exec(value);
  if (timeMatch === null) return false;
  onRead(`${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`);
  return true;
}

/** A comma-separated list, each entry trimmed and unquoted. */
export function readWordList(value: string): string[] {
  if (isBlankWord(value)) return [];
  return value.split(',').map((word) => word.trim().replace(/^["'“‘]+|["'”’]+$/g, '')).filter((word) => word !== '');
}

function readFilledList(value: string, onRead: (words: string[]) => void): boolean {
  const words = readWordList(value);
  if (words.length === 0) return false;
  onRead(words);
  return true;
}

function readWeekdays(value: string, onRead: (nights: RcpWeekday[]) => void): boolean {
  const shortNames = readWordList(value).map((dayName) => dayName.slice(0, 3).toLowerCase());
  const nights = RCP_WEEKDAYS.filter((weekday) => shortNames.includes(weekday.toLowerCase()));
  // A name that is not a day ("weekends") would otherwise vanish and quietly change the rule.
  if (nights.length === 0 || nights.length !== new Set(shortNames).size) return false;
  onRead(nights);
  return true;
}

/** "what it must cover | word, word" as one point, or null when either half is missing. */
export function readTextPoint(value: string): RcpTextPoint | null {
  const [label, wordsText = ''] = value.split('|');
  const words = readWordList(wordsText);
  return label.trim() !== '' && words.length > 0 ? { label: label.trim(), words } : null;
}

function readExtraRuleField(value: string): RcpExtraRuleField | null | undefined {
  if (isBlankWord(value) || value.toLowerCase().startsWith(NO_FIELD_WORD)) return null;
  const fieldEntry = Object.entries(RCP_EXTRA_RULE_FIELDS).find(([, fieldLabel]) => fieldLabel.toLowerCase() === value.toLowerCase());
  return fieldEntry?.[0] as RcpExtraRuleField | undefined;
}

/** One extra rule, or null when the section says there are none. */
function readExtraRule(section: TextSection, problems: string[]): RcpExtraRule | null {
  const rule: RcpExtraRule = { title: '', isOn: true, field: null, words: [], instruction: '' };
  readLabelledLines(section, {
    title: (value) => { rule.title = isBlankWord(value) ? '' : value; return true; },
    on: (value) => readSwitch(value, (isOn) => { rule.isOn = isOn; }),
    field: (value) => {
      const field = readExtraRuleField(value);
      if (field !== undefined) rule.field = field;
      return field !== undefined;
    },
    words: (value) => { rule.words = readWordList(value); return true; },
    'what it asks for': (value) => { rule.instruction = value; return true; },
  }, problems);
  if (rule.title !== '') return rule;
  if (rule.instruction !== '') problems.push(`An extra rule has no title, so it was left out: "${rule.instruction}"`);
  return null;
}

/** Drops the blank lines around a block of text, keeping those inside it. */
const trimBlankLines = (lines: readonly string[]) => lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

/** The email's wording, with the process owner line above it. */
function readEmail(section: TextSection, policy: RcpPolicy): void {
  const ownerPattern = /^\W*process owner\W*:\W*?\s*(.*)$/i;
  const ownerIndex = section.lines.findIndex((line) => line.trim() !== '');
  const ownerMatch = ownerIndex === -1 ? null : ownerPattern.exec(section.lines[ownerIndex].replace(/\*\*/g, ''));
  if (ownerMatch) policy.email.processOwnerName = isBlankWord(ownerMatch[1]) ? '' : ownerMatch[1].trim();
  const template = trimBlankLines(ownerMatch ? section.lines.slice(ownerIndex + 1) : section.lines);
  if (template !== '') policy.email.template = template;
}

/** Puts one section's values into the settings being built. */
function applySection(section: TextSection, policy: RcpPolicy, problems: string[]): void {
  const { window: windowRule, director, approval, justification, leadTime } = policy;
  const points: RcpTextPoint[] = [];
  const on = (rule: { isOn: boolean }) => (value: string) => readSwitch(value, (isOn) => { rule.isOn = isOn; });
  const readers: Partial<Record<SectionId, Record<string, (value: string) => boolean>>> = {
    period: {
      on: (value) => readSwitch(value, (isOn) => { policy.isEnabled = isOn; }),
      'first day': (value) => readDay(value, true, (dateIso) => { policy.firstDayIso = dateIso; }),
      'last day': (value) => readDay(value, false, (dateIso) => { policy.lastDayIso = dateIso; }),
      'ends at': (value) => readTime(value, true, (time) => { policy.lastDayEndTime = time; }),
    },
    window: {
      on: on(windowRule),
      nights: (value) => readWeekdays(value, (nights) => { windowRule.nights = nights; }),
      from: (value) => readTime(value, false, (time) => { windowRule.startTime = time; }),
      to: (value) => readTime(value, false, (time) => { windowRule.endTime = time; }),
    },
    director: { on: on(director) },
    approval: {
      on: on(approval),
      'file types': (value) => readFilledList(value, (fileTypes) => { approval.fileTypes = fileTypes.map((fileType) => fileType.replace(/^\./, '').toLowerCase()); }),
    },
    justification: {
      on: on(justification),
      point: (value) => {
        const point = readTextPoint(value);
        if (point !== null) points.push(point);
        return point !== null;
      },
    },
    leadTime: {
      on: on(leadTime),
      'business days': (value) => {
        if (!/^\d+$/.test(value) || Number(value) > MAX_LEAD_TIME_DAYS) return false;
        leadTime.businessDays = Number(value);
        return true;
      },
      'risk levels': (value) => readFilledList(value, (riskLevels) => { leadTime.riskLevels = riskLevels; }),
    },
  };
  const sectionReaders = readers[section.sectionId];
  if (sectionReaders) readLabelledLines(section, sectionReaders, problems);
  if (points.length > 0) justification.points = points;
  if (section.sectionId === 'email') readEmail(section, policy);
  if (section.sectionId === 'emailQuestions') {
    const questions = trimBlankLines(section.lines);
    policy.email.otherNightQuestions = isBlankWord(questions) ? '' : questions;
  }
}

/**
 * The settings a text describes, laid over the ones given: a section or line it does not hold keeps its value. When it
 * names extra rules at all, they replace the whole list, so a rule Change Management dropped goes away.
 */
export function applyRcpPolicyText(text: string, basePolicy: RcpPolicy): RcpPolicyTextReading {
  const problems: string[] = [];
  const policy = structuredClone(basePolicy);
  const sections = splitSections(stripCodeFences(text), problems);
  const extraRuleSections = sections.filter((section) => section.sectionId === 'extraRule');
  if (extraRuleSections.length > 0) {
    policy.extraRules = extraRuleSections.map((section) => readExtraRule(section, problems)).filter((rule) => rule !== null);
  }
  sections.filter((section) => section.sectionId !== 'extraRule').forEach((section) => applySection(section, policy, problems));
  return { policy, hasSettings: sections.length > 0, problems };
}

// ── Checking before saving ──

/** What still stops these settings from working, in words; empty when they can be saved. */
export function findRcpPolicyProblems(policy: RcpPolicy): string[] {
  const usedPlaceholders = listUsedPlaceholders(policy.email.template);
  const problemChecks: ReadonlyArray<[boolean, string]> = [
    [!isCalendarDay(policy.lastDayIso), 'The last day is missing.'],
    [policy.firstDayIso !== '' && policy.firstDayIso > policy.lastDayIso, 'The first day is after the last day.'],
    [policy.window.isOn && policy.window.nights.length === 0, 'Tick at least one night, or switch the implementation window rule off.'],
    [!policy.window.startTime || !policy.window.endTime, 'The implementation window needs a start and an end time.'],
    [policy.approval.isOn && policy.approval.fileTypes.length === 0, 'Name at least one file type for the approval, or switch that rule off.'],
    [policy.justification.isOn && policy.justification.points.length === 0, 'The justification rule needs at least one thing to explain, or switch it off.'],
    [policy.justification.points.some((point) => point.label.trim() === '' || point.words.length === 0), 'Each thing the justification must explain needs a name and at least one word to look for.'],
    [!Number.isInteger(policy.leadTime.businessDays) || policy.leadTime.businessDays < 0 || policy.leadTime.businessDays > MAX_LEAD_TIME_DAYS, `The days of notice must be a whole number from 0 to ${MAX_LEAD_TIME_DAYS}.`],
    [policy.leadTime.isOn && policy.leadTime.riskLevels.length === 0, 'Name at least one risk level that needs notice, or switch that rule off.'],
    [policy.extraRules.some((rule) => rule.title.trim() === '' || rule.instruction.trim() === ''), 'Each extra rule needs a name and what it asks for.'],
    [policy.extraRules.some((rule) => rule.field !== null && rule.words.length === 0), 'An extra rule that reads a box needs at least one word to look for.'],
    [[policy.email.template, policy.email.otherNightQuestions].some((text) => text.split('\n').some((line) => HEADING_PATTERN.test(line))), 'The email cannot have a line that starts and ends with ===, because the rules use those as headings.'],
    [!/^\s*Subject\s*:/i.test(policy.email.template), 'The approval email must start with a "Subject:" line.'],
    ...REQUIRED_EMAIL_PLACEHOLDERS.map((name): [boolean, string] => [!usedPlaceholders.has(name), `The approval email must use {{${name}}}.`]),
  ];
  return problemChecks.filter(([isProblem]) => isProblem).map(([, problemText]) => problemText);
}

/** Which settings differ between two versions, each as the text line it is written as — for "here is what changed". */
export function listRcpPolicyChanges(before: RcpPolicy, after: RcpPolicy): string[] {
  return listSettingLines(after).flatMap(([label, afterValue]) => {
    const beforeValue = new Map(listSettingLines(before)).get(label) ?? NONE_WORD;
    if (beforeValue === afterValue) return [];
    return [label.startsWith('Approval email') ? `${label}: changed` : `${label}: ${beforeValue} → ${afterValue}`];
  });
}

/** Every setting with the name a user knows it by. */
function listSettingLines(policy: RcpPolicy): Array<[string, string]> {
  const { window: windowRule, approval, justification, leadTime, email } = policy;
  return [
    ['The rules', policy.isEnabled ? 'on' : 'off'],
    ['First day', policy.firstDayIso || NONE_WORD],
    ['Last day', policy.lastDayIso || NONE_WORD],
    ['Ends at', policy.lastDayEndTime || NONE_WORD],
    ['Implementation window rule', windowRule.isOn ? 'on' : 'off'],
    ['Allowed nights', `${windowRule.nights.join(', ')}, ${windowRule.startTime} to ${windowRule.endTime}`],
    ['Requested By rule', policy.director.isOn ? 'on' : 'off'],
    ['Approval rule', approval.isOn ? 'on' : 'off'],
    ['Approval file types', approval.fileTypes.join(', ')],
    ['Justification rule', justification.isOn ? 'on' : 'off'],
    ['The justification must explain', justification.points.map((point) => `${point.label} (${point.words.join(', ')})`).join('; ')],
    ['Submitted early rule', leadTime.isOn ? 'on' : 'off'],
    ['Notice needed', `${leadTime.businessDays} business days for ${leadTime.riskLevels.join(', ')} risk`],
    ['Extra rules', policy.extraRules.map((rule) => `${rule.title} (${rule.isOn ? 'on' : 'off'}): ${rule.instruction}`
      + (rule.field === null ? '' : ` [${RCP_EXTRA_RULE_FIELDS[rule.field]}: ${rule.words.join(', ')}]`)).join('; ') || NONE_WORD],
    ['Change Process Owner', email.processOwnerName || NONE_WORD],
    ['Approval email wording', email.template],
    ['Approval email questions for other nights', email.otherNightQuestions],
  ];
}
