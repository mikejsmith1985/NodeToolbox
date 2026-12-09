// releaseAccount.ts — Builds an account of releases: reads the ServiceNow changes planned in a chosen period (the
// user's own, or anyone's that mention the search words), keeps the ones that match the user's search (ESI recon by
// default), and writes them up as a readable report plus a Copilot prompt that turns it into a short "what we shipped"
// post.
//
// Framework-first: the read goes through Toolbox's own snowFetch (so the Wizard's ServiceNow tab carries it), and the
// user is named the way "Load My Open Changes" names them (javascript:gs.getUserID()). What is new is only the
// date window, the search match and the write-up — no existing reader lists closed changes over a period.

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

/** Whose changes are read: only those assigned to the signed-in user, or anyone's that mention the search words. */
export type ReleaseSearchScope = 'mine' | 'anyone';

/** Everything the user can choose about a search. An empty word list means "every change in the period". */
export interface ReleaseSearchCriteria {
  includeTerms: string[];
  excludeTerms: string[];
  scope: ReleaseSearchScope;
  shouldSkipCancelled: boolean;
  /** The first and last days of the period, both counted in full. */
  windowStart: Date;
  windowEnd: Date;
}

/** The read's result: every change in the window, and those that match the search. */
export interface ReleaseAccountRead {
  windowStart: Date;
  windowEnd: Date;
  allChanges: ReleaseChange[];
  matchingChanges: ReleaseChange[];
}

// ── Constants ──

/** How far back the account looks unless the user picks another period: the user's original "last 3 months". */
export const RELEASE_WINDOW_MONTHS = 3;
/** The quick choices of period offered beside "pick your own dates". */
export const RELEASE_WINDOW_PRESET_MONTHS: readonly number[] = [1, 3, 6, 12];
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
// "^" separates conditions in a ServiceNow query, so it can never be part of a searched word.
const SNOW_QUERY_SEPARATOR_PATTERN = /\^/g;
/** The text fields ServiceNow itself searches when reading anyone's changes (it cannot ignore spaces the way we do). */
const SERVER_SEARCH_FIELDS: readonly string[] = ['short_description', 'description', 'justification'];
const CANCELLED_STATE_PATTERN = /cancel/i;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// ── Reading ServiceNow ──

/** The first moment of the day `months` calendar months before `now`, in the user's own time zone. */
export function calculateWindowStart(now: Date, months: number = RELEASE_WINDOW_MONTHS): Date {
  return new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
}

/** A "YYYY-MM-DD" date from a date picker as the local calendar day, or null when it is not a real date. */
export function parseDateOnly(dateText: string): Date | null {
  const dateMatch = DATE_ONLY_PATTERN.exec(dateText.trim());
  if (!dateMatch) return null;
  const parsedDate = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
  return parsedDate.getDate() === Number(dateMatch[3]) ? parsedDate : null;
}

/** A local calendar day as "YYYY-MM-DD", the form date pickers and ServiceNow's gs.dateGenerate both read. */
export function formatDateOnly(dateValue: Date): string {
  const monthText = String(dateValue.getMonth() + 1).padStart(2, '0');
  const dayText = String(dateValue.getDate()).padStart(2, '0');
  return `${dateValue.getFullYear()}-${monthText}-${dayText}`;
}

function cleanQueryWord(term: string): string {
  return term.replace(SNOW_QUERY_SEPARATOR_PATTERN, ' ').trim();
}

/** "Any of these fields contains any of these words" as a ServiceNow condition group. */
function buildServerWordCondition(terms: readonly string[]): string {
  return terms.map(cleanQueryWord).filter((term) => term !== '')
    .flatMap((term) => SERVER_SEARCH_FIELDS.map((fieldName) => `${fieldName}LIKE${term}`))
    .join('^OR');
}

/**
 * The request for the changes planned to start within the period, oldest first. "Planned start" is the release date
 * the change was scheduled for, so it is what places a release in the period. Reading anyone's changes always narrows
 * by the search words on the server too, or the read would return every change in the company.
 */
export function buildReleaseSearchPath(criteria: Pick<ReleaseSearchCriteria, 'includeTerms' | 'scope' | 'windowStart' | 'windowEnd'>): string {
  const startText = formatDateOnly(criteria.windowStart);
  const endText = formatDateOnly(criteria.windowEnd);
  const queryParts = [
    criteria.scope === 'mine' ? 'assigned_to=javascript:gs.getUserID()' : '',
    `start_date>=javascript:gs.dateGenerate('${startText}','00:00:00')`,
    `start_date<=javascript:gs.dateGenerate('${endText}','23:59:59')`,
    criteria.scope === 'anyone' ? buildServerWordCondition(criteria.includeTerms) : '',
    'ORDERBYstart_date',
  ].filter((queryPart) => queryPart !== '');
  return `${CHANGE_TABLE_PATH}?sysparm_query=${encodeURIComponent(queryParts.join('^'))}`
    + `&sysparm_limit=${RELEASE_READ_LIMIT}&sysparm_fields=${CHANGE_FIELDS}&sysparm_display_value=all`;
}

/** Whether the search can run, or the plain-English reason it cannot. */
export function describeSearchProblem(criteria: ReleaseSearchCriteria): string | null {
  if (criteria.windowStart.getTime() > criteria.windowEnd.getTime()) return 'The "from" date is after the "to" date.';
  if (criteria.scope === 'anyone' && criteria.includeTerms.length === 0) return 'Add at least one search word to look through everyone\'s changes.';
  return null;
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

function mentionsAnyTerm(squashedChangeText: string, terms: readonly string[]): boolean {
  return terms.some((term) => {
    const squashedTerm = squashText(term);
    return squashedTerm !== '' && squashedChangeText.includes(squashedTerm);
  });
}

/** Whether the change mentions any of the topic words anywhere a person would describe what it delivered. */
export function isChangeAboutTopic(change: ReleaseChange, topicTerms: readonly string[]): boolean {
  return mentionsAnyTerm(squashText(readSearchableText(change)), topicTerms);
}

/**
 * Whether a change matches the whole search: it mentions a search word (or there are none), mentions none of the
 * words to leave out, and — when asked — was not cancelled, since a cancelled change was never released.
 */
export function isChangeMatchingSearch(change: ReleaseChange, criteria: Pick<ReleaseSearchCriteria, 'includeTerms' | 'excludeTerms' | 'shouldSkipCancelled'>): boolean {
  if (criteria.shouldSkipCancelled && CANCELLED_STATE_PATTERN.test(change.stateLabel)) return false;
  const squashedChangeText = squashText(readSearchableText(change));
  if (mentionsAnyTerm(squashedChangeText, criteria.excludeTerms)) return false;
  return criteria.includeTerms.length === 0 || mentionsAnyTerm(squashedChangeText, criteria.includeTerms);
}

/** Reads the changes in the period and keeps those matching the search. A failed read throws ServiceNow's reason. */
export async function readReleaseAccount(criteria: ReleaseSearchCriteria): Promise<ReleaseAccountRead> {
  const reply = await snowFetch<{ result?: Array<Record<string, unknown>> }>(buildReleaseSearchPath(criteria));
  const allChanges = (reply?.result ?? []).map(parseReleaseChange).filter((change) => change.number !== '');
  return {
    windowStart: criteria.windowStart,
    windowEnd: criteria.windowEnd,
    allChanges,
    matchingChanges: allChanges.filter((change) => isChangeMatchingSearch(change, criteria)),
  };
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

/** "September 7, 2026 to December 7, 2026". */
export function describeReleasePeriod(window: Pick<ReleaseAccountRead, 'windowStart' | 'windowEnd'>): string {
  return `${formatLongDate(window.windowStart)} to ${formatLongDate(window.windowEnd)}`;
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
  const titleText = topicTerms.length > 0 ? `${topicTerms[0]} releases` : 'Releases';
  const periodText = describeReleasePeriod(accountRead);
  const changes = accountRead.matchingChanges;
  if (changes.length === 0) {
    const searchText = topicTerms.length > 0 ? ` that mention ${topicTerms.join(', ')}` : '';
    return `# ${titleText}\n\n_${periodText}_\n\nNo changes in this period${searchText} were found.`;
  }
  const releaseWord = changes.length === 1 ? 'release' : 'releases';
  const listLines = changes.map((change) => `- **${change.plannedStart || 'date not set'}** — ${change.number}: ${change.shortDescription || '(no title)'}`);
  return [
    `# ${titleText}`,
    `_${periodText}_`,
    `**${changes.length} ${releaseWord}** delivered in this period.`,
    '## At a glance',
    listLines.join('\n'),
    '## Release details',
    changes.map(buildChangeSection).join('\n\n'),
  ].join('\n\n');
}

/** A Copilot prompt that turns the account into a short, upbeat team post without inventing anything. */
export function buildReleasePostPrompt(accountText: string, topicTerms: readonly string[], periodText: string): string {
  const topicText = topicTerms.length > 0 ? `${topicTerms[0]} ` : '';
  return [
    `Below is an account of the ${topicText}releases delivered from ${periodText}, taken from our ServiceNow change records.`,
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
