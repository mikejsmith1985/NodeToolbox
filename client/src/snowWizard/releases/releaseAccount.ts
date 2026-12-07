// releaseAccount.ts — Builds an account of the user's releases: reads the ServiceNow changes they delivered over the
// last few months, keeps only the ones about one piece of work (ESI recon by default), and writes them up as a
// readable report plus a Copilot prompt that turns the report into a short "what we shipped" post.
//
// Framework-first: the read goes through Toolbox's own snowFetch (so the Wizard's ServiceNow tab carries it), and the
// user is named the way "Load My Open Changes" names them (javascript:gs.getUserID()). What is new is only the
// date window, the topic match and the write-up — no existing reader lists closed changes over a period.

import { snowFetch } from '../../services/snowApi.ts';
import { normalizeRichTextToPlainText } from '../../utils/richTextPlainText.ts';

// ── Types ──

/** One delivered change, as the account tells it. Dates are ServiceNow's own display text. */
export interface ReleaseChange {
  number: string;
  shortDescription: string;
  stateLabel: string;
  plannedStart: string;
  plannedEnd: string;
  /** ServiceNow's stored planned start (UTC "YYYY-MM-DD HH:mm:ss"), used to order and window changes. */
  plannedStartValue: string;
  closedAt: string;
  closeCode: string;
  configurationItem: string;
  businessService: string;
  assignmentGroup: string;
  description: string;
  justification: string;
  implementationPlan: string;
  testPlan: string;
  closeNotes: string;
}

/** The read's result: every change in the window, and those about the chosen topic. */
export interface ReleaseAccountRead {
  windowStart: Date;
  windowEnd: Date;
  allChanges: ReleaseChange[];
  matchingChanges: ReleaseChange[];
}

// ── Constants ──

/** How far back the account looks: the user's "last 3 months". */
export const RELEASE_WINDOW_MONTHS = 3;
/** What the account is about unless the user says otherwise. Matching ignores case, spaces and dashes. */
export const DEFAULT_RELEASE_TOPIC_TERMS: readonly string[] = ['ESI recon'];
/** Where the user's own topic words are remembered between visits. */
export const RELEASE_TOPIC_STORAGE_KEY = 'snowWizard:releaseTopicTerms';

const CHANGE_TABLE_PATH = '/api/now/table/change_request';
/** Enough for months of anyone's changes; the account says so if the cap is reached. */
export const RELEASE_READ_LIMIT = 500;
const CHANGE_FIELDS = [
  'number', 'short_description', 'state', 'start_date', 'end_date', 'closed_at', 'close_code', 'close_notes',
  'cmdb_ci', 'business_service', 'assignment_group',
  'description', 'justification', 'implementation_plan', 'test_plan',
].join(',');
/** Long text is trimmed in the report so a post-sized summary stays readable; the change link has the rest. */
const REPORT_TEXT_LIMIT = 600;
const TERM_SEPARATOR_PATTERN = /[,\n]/;

// ── Reading ServiceNow ──

/** The first moment of the day `months` calendar months before `now`, in the user's own time zone. */
export function calculateWindowStart(now: Date, months: number = RELEASE_WINDOW_MONTHS): Date {
  return new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
}

function formatDateOnly(dateValue: Date): string {
  const monthText = String(dateValue.getMonth() + 1).padStart(2, '0');
  const dayText = String(dateValue.getDate()).padStart(2, '0');
  return `${dateValue.getFullYear()}-${monthText}-${dayText}`;
}

/**
 * The request for the signed-in user's changes planned to start on or after `windowStart`, oldest first.
 * "Planned start" is the release date the change was scheduled for, so it is what places a release in the window.
 */
export function buildMyReleasesPath(windowStart: Date): string {
  const startText = formatDateOnly(windowStart);
  const query = `assigned_to=javascript:gs.getUserID()^start_date>=javascript:gs.dateGenerate('${startText}','00:00:00')^ORDERBYstart_date`;
  return `${CHANGE_TABLE_PATH}?sysparm_query=${encodeURIComponent(query)}`
    + `&sysparm_limit=${RELEASE_READ_LIMIT}&sysparm_fields=${CHANGE_FIELDS}&sysparm_display_value=all`;
}

function readDisplayText(fieldValue: unknown): string {
  if (typeof fieldValue === 'string') return fieldValue;
  if (typeof fieldValue !== 'object' || fieldValue === null) return '';
  const tableField = fieldValue as { display_value?: unknown; value?: unknown };
  return String(tableField.display_value ?? tableField.value ?? '');
}

function readStoredValue(fieldValue: unknown): string {
  if (typeof fieldValue === 'string') return fieldValue;
  if (typeof fieldValue !== 'object' || fieldValue === null) return '';
  return String((fieldValue as { value?: unknown }).value ?? '');
}

function readLongText(fieldValue: unknown): string {
  return normalizeRichTextToPlainText(readDisplayText(fieldValue)).trim();
}

/** One ServiceNow change record (read with display_value=all) as a ReleaseChange. */
export function parseReleaseChange(changeRecord: Record<string, unknown>): ReleaseChange {
  return {
    number: readDisplayText(changeRecord.number),
    shortDescription: readDisplayText(changeRecord.short_description).trim(),
    stateLabel: readDisplayText(changeRecord.state),
    plannedStart: readDisplayText(changeRecord.start_date),
    plannedEnd: readDisplayText(changeRecord.end_date),
    plannedStartValue: readStoredValue(changeRecord.start_date),
    closedAt: readDisplayText(changeRecord.closed_at),
    closeCode: readDisplayText(changeRecord.close_code),
    configurationItem: readDisplayText(changeRecord.cmdb_ci),
    businessService: readDisplayText(changeRecord.business_service),
    assignmentGroup: readDisplayText(changeRecord.assignment_group),
    description: readLongText(changeRecord.description),
    justification: readLongText(changeRecord.justification),
    implementationPlan: readLongText(changeRecord.implementation_plan),
    testPlan: readLongText(changeRecord.test_plan),
    closeNotes: readLongText(changeRecord.close_notes),
  };
}

/**
 * Whether a change was planned to start no later than `windowEnd`. Changes still scheduled for the future are not
 * releases "we've made" yet. A change with no readable stored date is kept rather than silently lost.
 */
export function isPlannedByWindowEnd(change: ReleaseChange, windowEnd: Date): boolean {
  const storedText = change.plannedStartValue.trim();
  if (storedText === '') return true;
  // ServiceNow stores dates in UTC as "YYYY-MM-DD HH:mm:ss".
  const plannedStartTime = Date.parse(`${storedText.replace(' ', 'T')}Z`);
  return Number.isNaN(plannedStartTime) || plannedStartTime <= windowEnd.getTime();
}

// ── Topic matching ──

/** Lower case with every run of spaces, dashes and punctuation removed, so "ESI-Recon" and "esirecon" agree. */
function squashText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** The user's comma- or line-separated topic words as a clean list. */
export function parseTopicTerms(termsText: string): string[] {
  return termsText.split(TERM_SEPARATOR_PATTERN).map((term) => term.trim()).filter((term) => squashText(term) !== '');
}

function readSearchableText(change: ReleaseChange): string {
  return [
    change.shortDescription, change.description, change.justification, change.implementationPlan, change.testPlan,
    change.closeNotes, change.configurationItem, change.businessService,
  ].join(' ');
}

/** Whether the change mentions any of the topic words anywhere a person would describe what it delivered. */
export function isChangeAboutTopic(change: ReleaseChange, topicTerms: readonly string[]): boolean {
  const squashedChangeText = squashText(readSearchableText(change));
  return topicTerms.some((term) => {
    const squashedTerm = squashText(term);
    return squashedTerm !== '' && squashedChangeText.includes(squashedTerm);
  });
}

/** Reads the user's changes in the window and keeps those about the topic. A failed read throws ServiceNow's reason. */
export async function readReleaseAccount(topicTerms: readonly string[], now: Date = new Date()): Promise<ReleaseAccountRead> {
  const windowStart = calculateWindowStart(now);
  const reply = await snowFetch<{ result?: Array<Record<string, unknown>> }>(buildMyReleasesPath(windowStart));
  const allChanges = (reply?.result ?? [])
    .map(parseReleaseChange)
    .filter((change) => change.number !== '' && isPlannedByWindowEnd(change, now));
  return { windowStart, windowEnd: now, allChanges, matchingChanges: allChanges.filter((change) => isChangeAboutTopic(change, topicTerms)) };
}

// ── Writing the account ──

function trimForReport(text: string): string {
  const singleSpacedText = text.replace(/\s+/g, ' ').trim();
  if (singleSpacedText.length <= REPORT_TEXT_LIMIT) return singleSpacedText;
  return `${singleSpacedText.slice(0, REPORT_TEXT_LIMIT).trimEnd()}…`;
}

function formatLongDate(dateValue: Date): string {
  return dateValue.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function buildChangeSection(change: ReleaseChange): string {
  const titleText = change.shortDescription || '(no title)';
  const outcomeText = [change.stateLabel, change.closeCode].filter((part) => part !== '').join(' — ');
  const whereText = [change.businessService, change.configurationItem].filter((part) => part !== '').join(' / ');
  const factLines = [
    `- **Planned:** ${change.plannedStart || 'not set'}${change.plannedEnd ? ` to ${change.plannedEnd}` : ''}`,
    outcomeText ? `- **Outcome:** ${outcomeText}${change.closedAt ? ` (closed ${change.closedAt})` : ''}` : '',
    whereText ? `- **Service / CI:** ${whereText}` : '',
    change.assignmentGroup ? `- **Team:** ${change.assignmentGroup}` : '',
    change.description ? `- **What it delivered:** ${trimForReport(change.description)}` : '',
    change.justification ? `- **Why:** ${trimForReport(change.justification)}` : '',
    change.testPlan ? `- **How it was tested:** ${trimForReport(change.testPlan)}` : '',
    change.closeNotes ? `- **Close notes:** ${trimForReport(change.closeNotes)}` : '',
  ].filter((line) => line !== '');
  return [`### ${change.number} — ${titleText}`, ...factLines].join('\n');
}

/** A readable Markdown account of the matching changes: a headline, a one-line-per-release list, then the details. */
export function renderReleaseAccount(accountRead: ReleaseAccountRead, topicTerms: readonly string[]): string {
  const topicName = topicTerms[0] ?? 'the chosen topic';
  const periodText = `${formatLongDate(accountRead.windowStart)} to ${formatLongDate(accountRead.windowEnd)}`;
  const changes = accountRead.matchingChanges;
  if (changes.length === 0) return `# ${topicName} releases\n\n_${periodText}_\n\nNo changes assigned to you in this period mention ${topicTerms.join(', ')}.`;
  const releaseWord = changes.length === 1 ? 'release' : 'releases';
  const listLines = changes.map((change) => `- **${change.plannedStart || 'date not set'}** — ${change.number}: ${change.shortDescription || '(no title)'}`);
  return [
    `# ${topicName} releases`,
    `_${periodText}_`,
    `**${changes.length} ${releaseWord}** delivered in this period.`,
    '## At a glance',
    listLines.join('\n'),
    '## Release details',
    changes.map(buildChangeSection).join('\n\n'),
  ].join('\n\n');
}

/** A Copilot prompt that turns the account into a short, upbeat team post without inventing anything. */
export function buildReleasePostPrompt(accountText: string, topicTerms: readonly string[]): string {
  const topicName = topicTerms[0] ?? 'this work';
  return [
    `Below is an account of the ${topicName} releases I delivered over the last ${RELEASE_WINDOW_MONTHS} months, taken from our ServiceNow change records.`,
    `Write a short, upbeat post (a "what we shipped" brag post) celebrating this work for my team and leadership.`,
    'Rules:',
    '- Use only facts in the account. Do not invent numbers, outcomes, people or dates.',
    '- Open with one headline sentence, then 3 to 6 bullets grouping the releases by theme, then one closing line.',
    '- Mention how many releases there were and the period they cover.',
    '- Plain business language a non-technical reader understands; no change numbers unless they help.',
    '',
    '--- ACCOUNT START ---',
    accountText,
    '--- ACCOUNT END ---',
  ].join('\n');
}
