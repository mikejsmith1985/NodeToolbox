// jiraSearchText.ts — Readies what someone typed in the Wizard's "By search" box before Jira sees it, and turns Jira's
// refusal into plain words.
//
// Owner report (Dec 2026): a search typed into the scope step came back as an error, and the likeliest cause was a
// parenthesis in the wrong place. Jira answers that with a 400 and the Wizard showed it as
// "Jira GET /rest/api/2/search?jql=…%28…&maxResults=100… failed: 400 — Error in the JQL Query: …", which a
// non-technical user cannot act on. So: the mistakes people make most (unbalanced brackets or quotes, curly quotes
// pasted from Outlook or Teams) are caught before the search runs, a bare list of issue keys or a pasted Jira search
// link is turned into the search it stands for, and anything Jira still refuses is shown as Jira's own reason only.

/** What the box will send to Jira, or the plain reason it cannot be sent yet. */
export interface PreparedJiraSearch {
  /** The search to run; empty when `problem` is set. */
  jql: string;
  /** A plain sentence saying what to fix, or null when the search is ready. */
  problem: string | null;
}

/** One Jira issue key, such as ABC-123. */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-\d+$/;
/** What may separate keys in a pasted list: commas, semicolons, spaces and line breaks. */
const KEY_LIST_SEPARATOR_PATTERN = /[\s,;]+/;
/** Curly double quotes that Outlook, Teams and Word put in place of straight ones. */
const CURLY_DOUBLE_QUOTE_PATTERN = /[\u201C\u201D\u201E\u201F\u2033]/g;
/** Curly single quotes, for the same reason. */
const CURLY_SINGLE_QUOTE_PATTERN = /[\u2018\u2019\u201A\u201B\u2032]/g;
/** The query part of a Jira search link (…/issues/?jql=…). */
const JQL_LINK_PARAMETER = 'jql';
/** The start of the message jiraGet throws: "Jira GET <path> failed: 400 — ". */
const JIRA_GET_FAILURE_PREFIX_PATTERN = /^Jira GET \S+ failed: (\d{3})(?: — )?/;
/** Jira's own preface on a syntax error, which repeats what the Wizard already says. */
const JIRA_JQL_ERROR_PREFACE_PATTERN = /^Error in the JQL Query:\s*/i;

const UNCLOSED_BRACKET_MESSAGE = 'This search opens a bracket "(" that it never closes. Add the missing ")" or remove the extra "(".';
const UNOPENED_BRACKET_MESSAGE = 'This search closes a bracket ")" that was never opened. Remove the extra ")" or add the missing "(".';
const UNCLOSED_QUOTE_MESSAGE = 'This search starts a quote (") that it never finishes. Add the closing quote or remove the extra one.';

// ── Rewrites: what the text stands for ──

/** Straight quotes in place of curly ones, which Jira does not treat as quotes at all. */
function straightenQuotes(searchText: string): string {
  return searchText.replace(CURLY_DOUBLE_QUOTE_PATTERN, '"').replace(CURLY_SINGLE_QUOTE_PATTERN, "'");
}

/** The search inside a pasted Jira search link, or null when the text is not such a link. */
function readJqlFromLink(searchText: string): string | null {
  if (!/^https?:\/\//i.test(searchText)) return null;
  try {
    return new URL(searchText).searchParams.get(JQL_LINK_PARAMETER);
  } catch {
    return null;
  }
}

/** The keys in a pasted list such as "ABC-1, ABC-2", or null when the text is anything else. */
function readIssueKeyList(searchText: string): string[] | null {
  const words = searchText.split(KEY_LIST_SEPARATOR_PATTERN).filter((word) => word !== '').map((word) => word.toUpperCase());
  if (words.length === 0 || !words.every((word) => ISSUE_KEY_PATTERN.test(word))) return null;
  return [...new Set(words)];
}

// ── Checks: the mistakes Jira would refuse ──

/**
 * Walks the search once, outside quoted text, counting brackets; a quote left open is reported first, because an
 * unfinished quote swallows every bracket after it and the bracket count would then point at the wrong thing.
 */
function findStructureProblem(jql: string): string | null {
  let openBracketCount = 0;
  let openQuote: string | null = null;
  for (let i = 0; i < jql.length; i++) {
    const character = jql[i];
    if (openQuote !== null) {
      if (character === '\\') i++;
      else if (character === openQuote) openQuote = null;
      continue;
    }
    if (character === '"' || character === "'") openQuote = character;
    else if (character === '(') openBracketCount++;
    else if (character === ')') {
      openBracketCount--;
      if (openBracketCount < 0) return UNOPENED_BRACKET_MESSAGE;
    }
  }
  if (openQuote !== null) return UNCLOSED_QUOTE_MESSAGE;
  return openBracketCount > 0 ? UNCLOSED_BRACKET_MESSAGE : null;
}

// ── Public ──

/**
 * Turns the "By search" box into the search Jira should run: a list of keys becomes `key in (…)`, a pasted search link
 * gives up its search, curly quotes are straightened, and unbalanced brackets or quotes are refused with a sentence
 * that says what to fix — so the user never waits on Jira only to be told the search could not be read.
 */
export function prepareJiraSearch(typedText: string): PreparedJiraSearch {
  const trimmedText = straightenQuotes(typedText.trim());
  if (trimmedText === '') return { jql: '', problem: 'Type a Jira search, or paste the issue keys, first.' };
  const issueKeys = readIssueKeyList(trimmedText);
  if (issueKeys) return { jql: `key in (${issueKeys.join(', ')})`, problem: null };
  const jql = (readJqlFromLink(trimmedText) ?? trimmedText).trim();
  const problem = findStructureProblem(jql);
  return problem ? { jql: '', problem } : { jql, problem: null };
}

/**
 * Re-words a failed search for a non-technical reader: the request path (a long run of %28 and %22) and the status
 * code are dropped, and Jira's own reason is kept. Anything that is not a Jira search failure is returned unchanged.
 */
export function describeSearchFailure(fetchError: string): string {
  const prefixMatch = JIRA_GET_FAILURE_PREFIX_PATTERN.exec(fetchError);
  if (!prefixMatch) return fetchError;
  const jiraReason = fetchError.slice(prefixMatch[0].length).replace(JIRA_JQL_ERROR_PREFACE_PATTERN, '').trim();
  if (prefixMatch[1] === '400') {
    return jiraReason ? `Jira could not read that search. ${jiraReason}` : 'Jira could not read that search. Check it for typing mistakes.';
  }
  return jiraReason ? `Jira refused the search (${prefixMatch[1]}). ${jiraReason}` : `Jira refused the search (${prefixMatch[1]}).`;
}
