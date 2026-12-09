// prbProblemStatement.ts — Puts the Defect's Jira key on the ServiceNow problem twice over: on the end of its Problem
// statement ("… Post Deploy Fix Needed - ENFCT-2175", GH #475) and in a work note ("Being tracked in Jira via defect
// ENFCT-2175"), so anyone opening the problem sees which Defect fixes it — even when the problem's state locks the
// statement, because a work note can still be added then.
//
// Framework-first: the read and the write go through Toolbox's own snowFetch, the same call every other Wizard
// ServiceNow write uses. What is custom is only the "already there?" check that keeps a retry from adding it twice.

import { snowFetch } from '../../services/snowApi.ts';

/** What sits between the problem's own words and the Defect key (owner's format, GH #475). */
export const DEFECT_KEY_SEPARATOR = ' - ';

const PROBLEM_TABLE_PATH = '/api/now/table/problem';
/** The Problem statement is the problem's short description in ServiceNow's table. */
const STATEMENT_FIELD = 'short_description';
/** The problem's work notes journal: writing it adds one note; reading it as display text returns every note. */
const WORK_NOTES_FIELD = 'work_notes';

/** The work note's wording (owner's wording, 2026-12-09). */
export function buildDefectWorkNote(defectKey: string): string {
  return `Being tracked in Jira via defect ${defectKey.trim()}`;
}

/**
 * Said when ServiceNow answered the write but the statement still lacks the key. The Table API quietly drops a field
 * the caller may not write (a state that locks the statement, a field rule), so the answer alone proves nothing.
 */
export const STATEMENT_NOT_SAVED_MESSAGE =
  "ServiceNow did not save the change — the problem's state may lock its Problem statement";

function escapeForPattern(plainText: string): string {
  return plainText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the statement already names the key as a whole word (ENFCT-217 is not ENFCT-2175). */
export function statementHasDefectKey(statement: string, defectKey: string): boolean {
  if (defectKey.trim() === '') return false;
  return new RegExp(`(^|[^A-Z0-9-])${escapeForPattern(defectKey.trim())}(?![0-9])`, 'i').test(statement);
}

/** The statement with " - <key>" on the end, or unchanged when it already names the key. */
export function appendDefectKey(statement: string, defectKey: string): string {
  if (statementHasDefectKey(statement, defectKey)) return statement;
  const trimmedStatement = statement.trimEnd();
  return trimmedStatement === '' ? defectKey : `${trimmedStatement}${DEFECT_KEY_SEPARATOR}${defectKey}`;
}

function buildProblemPath(problemSysId: string, fieldName: string, isDisplayText = false): string {
  const displayParam = isDisplayText ? '&sysparm_display_value=true' : '';
  return `${PROBLEM_TABLE_PATH}/${encodeURIComponent(problemSysId)}?sysparm_fields=${fieldName}${displayParam}`;
}

function patchProblem(problemSysId: string, fieldName: string, fieldValue: string): Promise<{ result?: Record<string, unknown> } | undefined> {
  return snowFetch<{ result?: Record<string, unknown> } | undefined>(buildProblemPath(problemSysId, fieldName), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [fieldName]: fieldValue }),
  });
}

async function readCurrentStatement(problemSysId: string): Promise<string> {
  const reply = await snowFetch<{ result?: { short_description?: string } }>(buildProblemPath(problemSysId, STATEMENT_FIELD));
  return reply?.result?.short_description ?? '';
}

/** The statement as ServiceNow holds it after the write: from the write's own answer, else read again. */
async function readSavedStatement(problemSysId: string, writeReply: { result?: Record<string, unknown> } | undefined): Promise<string> {
  const answeredStatement = writeReply?.result?.[STATEMENT_FIELD];
  return typeof answeredStatement === 'string' ? answeredStatement : readCurrentStatement(problemSysId);
}

/**
 * Adds " - <defect key>" to the problem's Problem statement. It reads the statement fresh first, so words someone
 * changed since the search are kept, and writes nothing when the key is already there. It then checks the key really
 * landed — ServiceNow answers success even when it drops a field it will not let the caller change — and throws when
 * it did not. Returns the statement as saved.
 */
export async function stampDefectKeyOnProblem(problemSysId: string, defectKey: string): Promise<string> {
  const currentStatement = await readCurrentStatement(problemSysId);
  const stampedStatement = appendDefectKey(currentStatement, defectKey);
  if (stampedStatement === currentStatement) return currentStatement;
  const writeReply = await patchProblem(problemSysId, STATEMENT_FIELD, stampedStatement);
  const savedStatement = await readSavedStatement(problemSysId, writeReply);
  if (!statementHasDefectKey(savedStatement, defectKey)) throw new Error(STATEMENT_NOT_SAVED_MESSAGE);
  return savedStatement;
}

/** Every work note on the problem as one block of text; empty when ServiceNow will not show them. */
async function readWorkNotesText(problemSysId: string): Promise<string> {
  try {
    const reply = await snowFetch<{ result?: { work_notes?: unknown } }>(buildProblemPath(problemSysId, WORK_NOTES_FIELD, true));
    const workNotes = reply?.result?.work_notes;
    return typeof workNotes === 'string' ? workNotes : '';
  } catch {
    // Not being able to read the notes must not stop the note being written; at worst a retry adds it twice.
    return '';
  }
}

/**
 * Adds the work note "Being tracked in Jira via defect <key>" to the problem, unless a note already names the key.
 * A work note can be added whatever state the problem is in, so this is how the key reaches a problem whose Problem
 * statement is locked. Returns true when a note was written, false when one was already there.
 */
export async function addDefectWorkNoteToProblem(problemSysId: string, defectKey: string): Promise<boolean> {
  const workNotesText = await readWorkNotesText(problemSysId);
  if (statementHasDefectKey(workNotesText, defectKey)) return false;
  await patchProblem(problemSysId, WORK_NOTES_FIELD, buildDefectWorkNote(defectKey));
  return true;
}
