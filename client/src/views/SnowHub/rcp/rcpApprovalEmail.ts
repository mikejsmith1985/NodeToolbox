// rcpApprovalEmail.ts — The RCP Director / Process Owner approval request email, drafted by AI Assist, and the RCP switch.
//
// Every Production change in the restricted change period needs the Director's (and/or the Change Process
// Owner's) email approval attached. Change Management publishes one template for that request (GH #441).
// Toolbox fills in every fact it holds and hands AI Assist everything else known about the change, so AI
// Assist can work out each remaining section itself. Only what truly cannot be worked out is asked — by AI
// Assist, in its own chat, with its best guess — and an email that still has a gap cannot be copied.
// The window is the exception: AI Assist confirms it with the sender every time, and sends the confirmed window
// back in a form Toolbox can read, so a corrected window is written to the change before its Change Record PDF
// (ServiceNow's own export, the attachment the template names) is downloaded.
//
// The email's wording is a setting (rcpEmailTemplate.ts), because Change Management may change its template. The switch
// is read here too: the RCP rules are temporary, so the whole checklist can be turned off.

import { CONVERSATIONAL_REPLY_INSTRUCTION, stripCodeFences } from '../chgFormula/assistantReplyText.ts';
import { fillRcpEmailTemplate, type RcpEmailValue } from './rcpEmailTemplate.ts';
import { describeLastDay, readRcpPolicy, saveRcpPolicy } from './rcpPolicy.ts';
import type { RcpPolicy, RcpWeekday } from './rcpPolicyTypes.ts';
import { readCentralDateTimeAsUtc, readWindowStartWeekday } from './rcpRules.ts';

/** The change facts the approval email is written from. */
export interface RcpApprovalEmailContext {
  changeNumber: string;
  shortDescription: string;
  environmentLabel: string;
  /** The planned window in Central Time, already worded. */
  windowText: string;
  /** The planned start as an ISO instant, to tell a weekday request from a weekend one; null when not set. */
  plannedStartUtc: string | null;
  /** The planned end as an ISO instant, to tell whether the window confirmed with the sender is the change's. */
  plannedEndUtc?: string | null;
  configItemName: string;
  /** The configuration item's owner; empty when it could not be read. */
  ciOwnerName: string;
  /** The CI owner's director or manager — the person the email goes to, never the CI owner; empty when it could not be read. */
  directorName: string;
  riskLabel: string;
  justification: string;
  backoutPlan: string;
  // ── Read only for an existing change (or from the builder's draft) — more for AI Assist to work from ──
  description?: string;
  implementationPlan?: string;
  riskImpactAnalysis?: string;
  testPlan?: string;
  impactLabel?: string;
  requestedByName?: string;
  assignmentGroupName?: string;
  /** One line per change task: number, type, summary, group / assignee and window. */
  changeTaskLines?: string[];
  /** The sender's name and contact block, learned from their last approval email. */
  senderName?: string;
  senderContact?: string;
}

const NOT_SET_TEXT = '(not set)';

/** True unless the RCP checklist has been switched off in this browser. */
export function readRcpRulesEnabled(storage: Storage = window.localStorage): boolean {
  return readRcpPolicy(storage).isEnabled;
}

/** Switches the RCP checklist on or off. */
export function writeRcpRulesEnabled(isEnabled: boolean, storage: Storage = window.localStorage): void {
  saveRcpPolicy({ ...readRcpPolicy(storage), isEnabled }, storage);
}

/**
 * The Change Process Owner the email is also addressed to; blank unless named in the settings. The template says
 * "Director and/or Change Process Owner", so the Process Owner is optional and never added on its own.
 */
export function readRcpProcessOwnerName(storage: Storage = window.localStorage): string {
  return readRcpPolicy(storage).email.processOwnerName;
}

/** Names the Change Process Owner; a blank name addresses the email to the Director alone. */
export function writeRcpProcessOwnerName(processOwnerName: string, storage: Storage = window.localStorage): void {
  const policy = readRcpPolicy(storage);
  saveRcpPolicy({ ...policy, email: { ...policy.email, processOwnerName: processOwnerName.trim() } }, storage);
}

// ── The sender ──

/** The sender's own name and contact block, learned from their last finished email. */
export interface RcpSenderDetails {
  senderName: string;
  senderContact: string;
}

const RCP_SENDER_NAME_STORAGE_KEY = 'tbxRcpSenderName';
const RCP_SENDER_CONTACT_STORAGE_KEY = 'tbxRcpSenderContact';
// The sign-off line the template ends with; the sender's name and contact follow it.
const SIGN_OFF_LINE_PATTERN = /^(thank you|thanks|regards|best regards|kind regards)[,.!]?$/i;
const ATTACHMENT_LINE_PATTERN = /^attachment:/i;

/** The sender's remembered name and contact block; blank until a finished email has been taken. */
export function readRcpSenderDetails(storage: Storage = window.localStorage): RcpSenderDetails {
  try {
    return {
      senderName: storage.getItem(RCP_SENDER_NAME_STORAGE_KEY)?.trim() ?? '',
      senderContact: storage.getItem(RCP_SENDER_CONTACT_STORAGE_KEY)?.trim() ?? '',
    };
  } catch {
    return { senderName: '', senderContact: '' };
  }
}

/** Remembers the sender's name and contact block for the next email. */
export function writeRcpSenderDetails(senderDetails: RcpSenderDetails, storage: Storage = window.localStorage): void {
  try {
    storage.setItem(RCP_SENDER_NAME_STORAGE_KEY, senderDetails.senderName.trim());
    storage.setItem(RCP_SENDER_CONTACT_STORAGE_KEY, senderDetails.senderContact.trim());
  } catch {
    // Remembering the sender is a convenience; the next email simply asks again.
  }
}

/**
 * The sender's name and contact block read from a finished email's sign-off, so the next email needs no
 * question about them. Null when the email has no recognisable sign-off.
 */
export function readRcpSenderFromEmail(emailText: string): RcpSenderDetails | null {
  const emailLines = emailText.split(/\r?\n/).map((emailLine) => emailLine.trim());
  const signOffIndex = emailLines.findIndex((emailLine) => SIGN_OFF_LINE_PATTERN.test(emailLine));
  if (signOffIndex === -1) {
    return null;
  }
  const signatureLines = [];
  for (const emailLine of emailLines.slice(signOffIndex + 1)) {
    if (emailLine === '' || ATTACHMENT_LINE_PATTERN.test(emailLine)) break;
    signatureLines.push(emailLine);
  }
  const [senderName = '', ...contactLines] = signatureLines;
  return senderName === '' ? null : { senderName, senderContact: contactLines.join(' ') };
}

// ── The template ──

/** Whether the template's "why not an allowed night" questions belong in this email; kept when the start is unknown. */
function needsOtherNightQuestions(plannedStartUtc: string | null, policy: RcpPolicy): boolean {
  const startWeekday = readWindowStartWeekday(plannedStartUtc, policy);
  return startWeekday === null || !policy.window.nights.includes(startWeekday as RcpWeekday);
}

/** What goes in each of the template's placeholders, and what to ask for when the app does not hold it. */
function buildEmailValues(context: RcpApprovalEmailContext, processOwnerName: string, policy: RcpPolicy): Record<string, RcpEmailValue> {
  const lastDay = describeLastDay(policy);
  const processOwner = processOwnerName.trim();
  return {
    'change number': { value: context.changeNumber, missingDescription: 'change number' },
    'director or manager': { value: context.directorName, missingDescription: 'name of the CI owner\'s director or manager' },
    'and process owner': { value: processOwner ? ` and ${processOwner}` : '', missingDescription: null },
    title: { value: context.shortDescription, missingDescription: 'change title' },
    'configuration item': { value: context.configItemName, missingDescription: 'service and configuration items' },
    'CI owner': { value: context.ciOwnerName, missingDescription: 'CI owner' },
    window: { value: context.windowText, missingDescription: 'date, start time and end time — Central Time' },
    risk: { value: context.riskLabel, missingDescription: 'risk level' },
    'last day': { value: lastDay.long, missingDescription: null },
    'period end': { value: lastDay.withTime, missingDescription: null },
    'sender name': { value: context.senderName ?? '', missingDescription: 'your name' },
    'sender contact': { value: context.senderContact ?? '', missingDescription: 'team / contact information' },
  };
}

/**
 * The RCP approval request email (GH #441) in the wording the settings hold, with every fact Toolbox has filled in.
 * Sections AI Assist writes are [WRITE: …]; a fact Toolbox does not hold is [CONFIRM: …], which AI Assist
 * works out from the change or asks the sender about — never leaves in the finished email.
 */
export function buildRcpApprovalEmailTemplate(context: RcpApprovalEmailContext, processOwnerName: string, policy: RcpPolicy = readRcpPolicy()): string {
  return fillRcpEmailTemplate(
    policy.email.template,
    buildEmailValues(context, processOwnerName, policy),
    needsOtherNightQuestions(context.plannedStartUtc, policy) ? policy.email.otherNightQuestions : '',
  );
}

// ── The prompt ──

/** One labelled fact for the prompt, with an empty value shown plainly. */
function renderFact(label: string, value: string | undefined): string {
  return `${label}: ${value?.trim() || NOT_SET_TEXT}`;
}

/** Everything known about the change, for AI Assist to work each section out from. */
function renderChangeFacts(context: RcpApprovalEmailContext): string[] {
  return [
    'Everything known about the change:',
    renderFact('Change number', context.changeNumber),
    renderFact('Title', context.shortDescription),
    renderFact('Environment', context.environmentLabel),
    renderFact('Configuration item', context.configItemName),
    renderFact('CI owner', context.ciOwnerName),
    renderFact('CI owner\'s director or manager (the email is addressed to them)', context.directorName),
    renderFact('Requested By', context.requestedByName),
    renderFact('Assignment group', context.assignmentGroupName),
    renderFact('Planned window (Central Time)', context.windowText),
    renderFact('Risk', context.riskLabel),
    renderFact('Impact', context.impactLabel),
    renderFact('Description', context.description),
    renderFact('Justification', context.justification),
    renderFact('Implementation plan', context.implementationPlan),
    renderFact('Risk and impact analysis', context.riskImpactAnalysis),
    renderFact('Test plan', context.testPlan),
    renderFact('Backout plan', context.backoutPlan),
    `Change tasks: ${context.changeTaskLines?.length ? `\n${context.changeTaskLines.map((taskLine) => `- ${taskLine}`).join('\n')}` : NOT_SET_TEXT}`,
    renderFact('Sender (from their last approval email)', [context.senderName, context.senderContact].filter(Boolean).join(' — ')),
  ];
}

// How AI Assist completes the email: infer first, ask only what it truly cannot, and never leave a placeholder.
const EMAIL_RULES = [
  'Rules:',
  '- Keep every line of the template word for word, in the same order. Change only the [WRITE: …] and [CONFIRM: …] markers.',
  '- Work out every marker yourself from the facts above before asking anything. For example: the expected impact and any outage come from the risk and '
    + 'impact analysis, the implementation plan and the task windows; why it must happen during RCP and the impact of '
    + 'deferring come from the justification and description; the weekday answers come from the justification and the window.',
  '- Address the email to the CI owner\'s director or manager, never to the CI owner. When their name is not in the facts, '
    + 'ask me for it — do not put the CI owner or the Requested By person in their place.',
  '- Use the window I confirm (see below) everywhere the email names the window.',
  '- Write each [WRITE: …] section as one to three plain, professional sentences. Never invent names, dates, counts, '
    + 'impacts or evidence the facts do not support.',
  '- Only when something truly cannot be worked out from the facts, ask me — in ONE chat message, as a short numbered '
    + 'list, as few questions as possible, each with your best guess so I can simply reply "yes" or correct it.',
  '- The finished email must contain no [ ] markers, no placeholders and nothing marked TBD.',
];

// ── The window, confirmed every time ──

/** The line that starts the confirmed window in AI Assist's reply. */
export const RCP_WINDOW_MARKER = '=== WINDOW ===';
/** The line that starts the email in AI Assist's reply. */
export const RCP_EMAIL_MARKER = '=== EMAIL ===';
const UNCONFIRMED_WINDOW_PLACEHOLDER = '(window not confirmed)';
// One end of the confirmed window: "Start: 2026-10-16 19:00", Central Time, 24-hour clock.
const WINDOW_START_PATTERN = /^\s*Start:\s*(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/im;
const WINDOW_END_PATTERN = /^\s*End:\s*(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/im;
const MILLISECONDS_PER_MINUTE = 60_000;

/** A window as two ISO instants. */
export interface RcpConfirmedWindow {
  plannedStartUtc: string;
  plannedEndUtc: string;
}

/** The question AI Assist asks about the window, every time: the change's own window, or when it should be. */
function buildWindowQuestion(context: RcpApprovalEmailContext): string {
  return context.windowText.trim()
    ? `"The window for this change is ${context.windowText.trim()}. Is this correct? If not, when?"`
    : '"This change has no window yet. When should it be?"';
}

/**
 * The window rules: AI Assist confirms the window with the sender every time — the approval names it, and a wrong
 * window is easy to miss — then sends the confirmed window back where Toolbox can read it and update the change.
 */
function buildWindowRules(context: RcpApprovalEmailContext): string[] {
  return [
    'The window — confirm it with me every time, even when nothing else is unclear:',
    `- Before writing the final email, ask me: ${buildWindowQuestion(context)} Put it first in your one chat message of questions.`,
    '- Use the window I confirm or give you everywhere in the email, worded like the template\'s window line.',
    `- In your final reply, put the confirmed window under ${RCP_WINDOW_MARKER} as two lines, Central Time, 24-hour clock:`,
    '  Start: YYYY-MM-DD HH:MM',
    '  End: YYYY-MM-DD HH:MM',
  ];
}

/** The final reply's shape: the confirmed window, then the email, each under its marker line, in one code block. */
function buildReplyFormatLines(): string[] {
  return [
    'Your final reply holds both, in ONE code block, each under its marker line:',
    RCP_WINDOW_MARKER,
    'Start: YYYY-MM-DD HH:MM',
    'End: YYYY-MM-DD HH:MM',
    RCP_EMAIL_MARKER,
    '<the whole email>',
    '',
    CONVERSATIONAL_REPLY_INSTRUCTION.replace('the fields', 'the window and the email'),
  ];
}

/** One end of the window as a UTC instant, or null when the line is missing or not a real time. */
function readWindowEnd(windowText: string, endPattern: RegExp): string | null {
  const endMatch = endPattern.exec(windowText);
  if (endMatch === null) return null;
  const [, dateIso, hourText, minuteText] = endMatch;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  return hour > 23 || minute > 59 ? null : readCentralDateTimeAsUtc(dateIso, hour, minute);
}

/** The window the sender confirmed, from the reply's window section; null when it is missing or ends before it starts. */
export function readRcpConfirmedWindow(windowText: string): RcpConfirmedWindow | null {
  const plannedStartUtc = readWindowEnd(windowText, WINDOW_START_PATTERN);
  const plannedEndUtc = readWindowEnd(windowText, WINDOW_END_PATTERN);
  if (plannedStartUtc === null || plannedEndUtc === null || plannedEndUtc <= plannedStartUtc) return null;
  return { plannedStartUtc, plannedEndUtc };
}

/** True when the change already holds the confirmed window, to the minute. */
export function doesRcpWindowMatchChange(confirmedWindow: RcpConfirmedWindow, plannedStartUtc: string | null | undefined, plannedEndUtc: string | null | undefined): boolean {
  const toMinute = (instantIso: string | null | undefined) => (instantIso ? Math.floor(Date.parse(instantIso) / MILLISECONDS_PER_MINUTE) : Number.NaN);
  return toMinute(confirmedWindow.plannedStartUtc) === toMinute(plannedStartUtc)
    && toMinute(confirmedWindow.plannedEndUtc) === toMinute(plannedEndUtc);
}

/** The prompt that has AI Assist complete the RCP approval request email, asking the sender only what it must. */
export function buildRcpApprovalEmailPrompt(context: RcpApprovalEmailContext, processOwnerName: string, policy: RcpPolicy = readRcpPolicy()): string {
  return [
    `Complete this RCP approval request email for a ${context.environmentLabel || 'Production'} change during the `
      + `Restricted Change Period (RCP, through ${describeLastDay(policy).long}). It goes to the CI owner's director or manager `
      + 'and/or the Change Process Owner, so it must be complete and correct — no gaps.',
    '',
    ...renderChangeFacts(context),
    '',
    ...EMAIL_RULES,
    '',
    'Template:',
    buildRcpApprovalEmailTemplate(context, processOwnerName, policy),
    '',
    ...buildWindowRules(context),
    '',
    ...buildReplyFormatLines(),
  ].join('\n');
}

// ── Gaps left in the pasted email ──

/** One placeholder still in the email, and what it stands for. */
export interface RcpEmailGap {
  placeholderText: string;
  questionText: string;
}

// Any [bracketed] text is a placeholder: the finished template has no brackets of its own.
const BRACKETED_PLACEHOLDER_PATTERN = /\[([^\]\n]+)\]/g;
const PLACEHOLDER_PREFIX_PATTERN = /^\s*(?:CONFIRM|WRITE)\s*:\s*/i;
// Filler words a draft uses where a fact belongs.
const FILLER_PLACEHOLDERS = ['(not set)', 'TBD', 'TBA'];
// The email's Subject line, allowing the bold marks an answer engine puts on it ("**Subject:** …").
const SUBJECT_LINE_PATTERN = /^\s*(?:\*\*)?Subject(?:\*\*)?\s*:/im;

/** True when a filler word stands alone in the email, not inside a longer word. */
function containsFiller(emailText: string, fillerText: string): boolean {
  const escapedFiller = fillerText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z])${escapedFiller}([^A-Za-z]|$)`).test(emailText);
}

/**
 * Every placeholder still in the pasted email, once each, in the order found: [CONFIRM: …], [WRITE: …], any
 * other [bracketed] text, then filler such as "(not set)" or "TBD". While any remain, the email is not ready.
 */
export function findRcpEmailGaps(emailText: string): RcpEmailGap[] {
  const gapsByPlaceholder = new Map<string, RcpEmailGap>();
  for (const placeholderMatch of emailText.matchAll(BRACKETED_PLACEHOLDER_PATTERN)) {
    const placeholderText = placeholderMatch[0];
    if (!gapsByPlaceholder.has(placeholderText)) {
      gapsByPlaceholder.set(placeholderText, { placeholderText, questionText: placeholderMatch[1].replace(PLACEHOLDER_PREFIX_PATTERN, '').trim() });
    }
  }
  for (const fillerText of FILLER_PLACEHOLDERS) {
    if (containsFiller(emailText, fillerText)) {
      gapsByPlaceholder.set(fillerText, { placeholderText: fillerText, questionText: `A value the email shows as "${fillerText}"` });
    }
  }
  return [...gapsByPlaceholder.values()];
}

/**
 * Every gap in what goes to the approver: the email's placeholders, and a window that was not confirmed — the
 * approval names the window, so the email is not ready until the sender has confirmed it.
 */
export function findRcpDraftGaps(emailText: string, windowText: string): RcpEmailGap[] {
  const windowGaps = readRcpConfirmedWindow(windowText) === null
    ? [{ placeholderText: UNCONFIRMED_WINDOW_PLACEHOLDER, questionText: 'The change window, confirmed with you' }]
    : [];
  return [...findRcpEmailGaps(emailText), ...windowGaps];
}

/**
 * True when the pasted text is AI Assist's question rather than the email — it has no Subject line and asks
 * something. The question is answered in the AI chat; only the finished email comes back here.
 */
export function isRcpEmailQuestionReply(replyText: string): boolean {
  const pastedText = stripCodeFences(replyText);
  return !SUBJECT_LINE_PATTERN.test(pastedText) && pastedText.includes('?');
}

/** The follow-up prompt for an email that came back with gaps: work each out, or ask, then resend it with its window. */
export function buildRcpEmailGapPrompt(emailText: string, windowText: string, gaps: readonly RcpEmailGap[]): string {
  return [
    'The RCP approval email below still has gaps the Director must not see:',
    ...gaps.map((gap) => `- ${gap.placeholderText}${gap.placeholderText === UNCONFIRMED_WINDOW_PLACEHOLDER ? ' — confirm the window with me' : ''}`),
    '',
    'Work out each one from the change facts earlier in this chat. Only if one truly cannot be worked out, ask me in '
      + 'ONE chat message — a short numbered list, each with your best guess so I can reply "yes".',
    'Then send it again, unchanged apart from the gaps, with no [ ] markers, placeholders or TBD left.',
    '',
    RCP_WINDOW_MARKER,
    windowText,
    RCP_EMAIL_MARKER,
    emailText,
    '',
    ...buildReplyFormatLines(),
  ].join('\n');
}

// ── Reading the reply ──

// Google's AI Mode — the team's only assistant (GH #499) — answers as a document: an intro sentence, bold labels, and a
// closing offer to help further. None of that belongs in an email sent to a Director.
// The closing offer: addressed to the person asking, and promising more work ("If you'd like, I can…", "Would you like
// me to…"). An email's own lines ("Let me know if you have questions") never promise the assistant's work, so stay.
const ASSISTANT_OFFER_LINE_PATTERN = /^(?:if you(?:'d| would)? (?:like|want|prefer|provide|share|send|give|tell)|would you like|do you want|want me to|let me know if you(?:'d| would) like me|i can also)\b.*\b(?:i can|i could|i'll|i will|me to)\b/i;
// A line that only separates the email from the offer, or a code fence.
const SEPARATOR_LINE_PATTERN = /^\s*(?:-{3,}|\*{3,}|_{3,}|```[\w-]*)\s*$/;
// Markdown bold marks, which a plain-text email must not carry: "**Subject:** …".
const BOLD_MARK_PATTERN = /\*\*/g;
// A window line written anywhere in the reply, bold or not: "**Start:** 2026-10-16 19:00".
const WINDOW_LINE_PATTERN = /^\s*(?:Start|End)\s*:/i;

/** The email without the closing offer and separators an answer engine adds after it. */
function dropClosingOffer(emailText: string): string {
  const emailLines = emailText.split(/\r?\n/);
  while (emailLines.length > 0) {
    const lastLine = emailLines[emailLines.length - 1].trim();
    if (lastLine !== '' && !SEPARATOR_LINE_PATTERN.test(lastLine) && !ASSISTANT_OFFER_LINE_PATTERN.test(lastLine)) break;
    emailLines.pop();
  }
  return emailLines.join('\n').trim();
}

/** The email when the reply has no email marker: from its Subject line on — an intro before it is the assistant's own. */
function readUnmarkedEmail(replyBody: string): string {
  const subjectMatch = SUBJECT_LINE_PATTERN.exec(replyBody);
  return subjectMatch ? replyBody.slice(subjectMatch.index) : replyBody;
}

/** The window lines when the reply has no window marker: any "Start:" / "End:" lines written before the email. */
function readUnmarkedWindow(replyBody: string, emailStartIndex: number): string {
  return replyBody.slice(0, emailStartIndex).split(/\r?\n/).filter((replyLine) => WINDOW_LINE_PATTERN.test(replyLine))
    .map((windowLine) => windowLine.trim()).join('\n');
}

/**
 * The confirmed window and the email out of AI Assist's reply. Each is read under its marker line when the reply has
 * them. Without them — Google's AI Mode ignores marker lines (GH #499) — the email runs from its Subject line, and the
 * window is the "Start:" / "End:" lines written before it. An intro and a closing offer are never part of the email. A
 * reply with no window is taken as the email alone — which the gap check then asks AI Assist to confirm.
 */
export function readRcpEmailReply(replyText: string): { windowText: string; emailText: string } {
  const replyBody = stripCodeFences(replyText).replace(BOLD_MARK_PATTERN, '');
  const windowIndex = replyBody.indexOf(RCP_WINDOW_MARKER);
  const emailIndex = replyBody.indexOf(RCP_EMAIL_MARKER);
  if (emailIndex === -1) {
    const unmarkedBody = replyBody.replace(RCP_WINDOW_MARKER, '');
    const emailText = readUnmarkedEmail(unmarkedBody);
    return { windowText: readUnmarkedWindow(unmarkedBody, unmarkedBody.length - emailText.length), emailText: dropClosingOffer(emailText) };
  }
  return {
    windowText: windowIndex === -1 || windowIndex > emailIndex
      ? readUnmarkedWindow(replyBody, emailIndex)
      : replyBody.slice(windowIndex + RCP_WINDOW_MARKER.length, emailIndex).trim(),
    emailText: dropClosingOffer(replyBody.slice(emailIndex + RCP_EMAIL_MARKER.length)),
  };
}

/** The pasted email, out of its code block and without an intro or closing offer, with its word count. */
export function readApprovalEmailReply(replyText: string): { emailText: string; wordCount: number } {
  const replyBody = stripCodeFences(replyText).replace(BOLD_MARK_PATTERN, '');
  const emailText = dropClosingOffer(readUnmarkedEmail(replyBody));
  return { emailText, wordCount: emailText === '' ? 0 : emailText.split(/\s+/).length };
}
