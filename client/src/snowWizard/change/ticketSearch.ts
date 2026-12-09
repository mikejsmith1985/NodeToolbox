// ticketSearch.ts — Finds existing ServiceNow changes (CHG) or change tasks (CTASK) by number or by words in their short description.
//
// The template library turns an existing ticket into a template, so people first need to find the ticket. Most know
// the number; many only remember roughly what it said. One box takes either: a full number looks that ticket up,
// anything else searches numbers and short descriptions, newest first.

import { snowFetch } from '../../services/snowApi.ts';
import { extractStringValue } from '../../views/SnowHub/hooks/snowFieldValues.ts';

/** Which kind of ticket is being searched for. */
export type SnowTicketKind = 'chg' | 'ctask';

/** One search hit, as the result list shows it. */
export interface SnowTicketSummary {
  number: string;
  shortDescription: string;
  state: string;
  assignmentGroupName: string;
  createdOn: string;
  /** For a CTASK: the number of the change it belongs to; empty for a CHG. */
  parentChangeNumber: string;
}

// The ServiceNow table each kind of ticket lives in.
const TICKET_TABLE_BY_KIND: Record<SnowTicketKind, string> = { chg: 'change_request', ctask: 'change_task' };
// Each kind's number prefix, so "CHG0012345" is looked up exactly instead of searched for.
const NUMBER_PATTERN_BY_KIND: Record<SnowTicketKind, RegExp> = { chg: /^CHG\d+$/i, ctask: /^CTASK\d+$/i };
// A search shows at most this many hits; a person narrows the words rather than scrolling hundreds.
export const TICKET_SEARCH_RESULT_LIMIT = 25;
// Only the columns the result list shows, so a broad search stays quick.
const SEARCH_RESULT_FIELDS = 'number,short_description,state,assignment_group,sys_created_on,change_request';
// "^" joins conditions in a ServiceNow encoded query, so typed text must never carry one.
const ENCODED_QUERY_SEPARATOR_PATTERN = /\^/g;

/**
 * The ServiceNow encoded query for what was typed: an exact number lookup, or a search of numbers and short
 * descriptions, newest first. Null when nothing searchable was typed.
 */
export function buildTicketSearchQuery(ticketKind: SnowTicketKind, searchText: string): string | null {
  const cleanedText = searchText.replace(ENCODED_QUERY_SEPARATOR_PATTERN, ' ').trim();
  if (!cleanedText) return null;
  if (NUMBER_PATTERN_BY_KIND[ticketKind].test(cleanedText)) return `number=${cleanedText.toUpperCase()}`;
  return `short_descriptionLIKE${cleanedText}^ORnumberLIKE${cleanedText}^ORDERBYDESCsys_created_on`;
}

/** The Table API path that runs the search, or null when nothing searchable was typed. */
export function buildTicketSearchPath(ticketKind: SnowTicketKind, searchText: string): string | null {
  const encodedQuery = buildTicketSearchQuery(ticketKind, searchText);
  if (encodedQuery === null) return null;
  return `/api/now/table/${TICKET_TABLE_BY_KIND[ticketKind]}?sysparm_query=${encodeURIComponent(encodedQuery)}`
    + `&sysparm_fields=${SEARCH_RESULT_FIELDS}&sysparm_display_value=true&sysparm_limit=${TICKET_SEARCH_RESULT_LIMIT}`;
}

/** Reads the Table API reply into result rows, skipping any row with no number (it could not be loaded later). */
export function readTicketSearchResults(replyBody: unknown): SnowTicketSummary[] {
  const resultRows = (replyBody as { result?: unknown } | null)?.result;
  if (!Array.isArray(resultRows)) return [];
  return resultRows
    .map((resultRow: Record<string, unknown>) => ({
      number:              extractStringValue(resultRow.number).trim(),
      shortDescription:    extractStringValue(resultRow.short_description),
      state:               extractStringValue(resultRow.state),
      assignmentGroupName: extractStringValue(resultRow.assignment_group),
      createdOn:           extractStringValue(resultRow.sys_created_on),
      parentChangeNumber:  extractStringValue(resultRow.change_request),
    }))
    .filter((ticketSummary) => ticketSummary.number !== '');
}

/** Searches ServiceNow for tickets of one kind; an empty search returns no rows without asking ServiceNow. */
export async function searchSnowTickets(ticketKind: SnowTicketKind, searchText: string): Promise<SnowTicketSummary[]> {
  const searchPath = buildTicketSearchPath(ticketKind, searchText);
  if (searchPath === null) return [];
  return readTicketSearchResults(await snowFetch<unknown>(searchPath));
}
