// SnowTicketFinder.tsx — Search ServiceNow for an existing CHG or CTASK, then save it as a template as it stands or open it to edit first.
//
// One box takes a number or a few words. Each hit offers the two things the template library does with a ticket, so
// nobody has to copy a number from one screen into another.

import { useId, useState, type FormEvent } from 'react';

import styles from './ChangeWizard.module.css';
import { searchSnowTickets, type SnowTicketKind, type SnowTicketSummary } from './ticketSearch.ts';

/** What the finder needs from the screen it sits on. */
export interface SnowTicketFinderProps {
  ticketKind: SnowTicketKind;
  /** Saves the ticket as a template unchanged; resolves to the sentence that says what was saved. */
  onSaveAsIs: (ticket: SnowTicketSummary) => Promise<string>;
  /** Opens the ticket's values in the template editor, to adjust before saving. */
  onEditFirst: (ticket: SnowTicketSummary) => Promise<void>;
}

// The name each kind of ticket goes by on screen.
const TICKET_LABEL_BY_KIND: Record<SnowTicketKind, string> = { chg: 'change (CHG)', ctask: 'task (CTASK)' };
const PLACEHOLDER_BY_KIND: Record<SnowTicketKind, string> = {
  chg: 'CHG0012345, or words from its short description',
  ctask: 'CTASK0012345, or words from its short description',
};
// ServiceNow answers 401 when the session behind the Wizard has lapsed; a reload of ServiceNow fixes it.
const SESSION_REFUSED_TEXT = 'ServiceNow refused the request (401). Reload this ServiceNow page, open the Wizard again, then try again.';

/** What the finder shows below the box. */
type FinderOutcome =
  | { kind: 'idle' }
  | { kind: 'results'; tickets: SnowTicketSummary[]; searchedText: string }
  | { kind: 'failed'; message: string };

/** One readable sentence for a failure. */
function describeFailure(failure: unknown, fallbackMessage: string): string {
  const message = failure instanceof Error ? failure.message : fallbackMessage;
  return message.includes('401') ? SESSION_REFUSED_TEXT : message;
}

/** "on CHG001 · Closed · ESI · 2026-12-01" — the facts that tell two similar tickets apart. */
function describeTicket(ticket: SnowTicketSummary): string {
  return [ticket.parentChangeNumber ? `on ${ticket.parentChangeNumber}` : '', ticket.state, ticket.assignmentGroupName, ticket.createdOn]
    .filter((factText) => factText.trim() !== '')
    .join(' · ');
}

/** One hit with its two actions; both wait while any ticket is loading. */
function TicketResult({ ticket, isBusy, onSaveAsIs, onEditFirst }: { ticket: SnowTicketSummary; isBusy: boolean; onSaveAsIs: () => void; onEditFirst: () => void }) {
  return (
    <li className={styles.card}>
      <h4 className={styles.cardTitle}>{`${ticket.number} — ${ticket.shortDescription || 'No short description'}`}</h4>
      <p className={styles.hint}>{describeTicket(ticket)}</p>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} aria-label={`Save ${ticket.number} as a template`} disabled={isBusy} onClick={onSaveAsIs}>Save as a template</button>
        <button type="button" className={styles.secondaryButton} aria-label={`Edit ${ticket.number} before saving`} disabled={isBusy} onClick={onEditFirst}>Edit it first</button>
      </div>
    </li>
  );
}

/** The search, its results, and the two ticket actions. */
function useTicketFinder({ ticketKind, onSaveAsIs, onEditFirst }: SnowTicketFinderProps) {
  const [isSearching, setIsSearching] = useState(false);
  const [outcome, setOutcome] = useState<FinderOutcome>({ kind: 'idle' });
  const [busyTicketNumber, setBusyTicketNumber] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ isError: boolean; text: string } | null>(null);

  async function search(searchText: string): Promise<void> {
    setIsSearching(true);
    setActionMessage(null);
    try {
      setOutcome({ kind: 'results', tickets: await searchSnowTickets(ticketKind, searchText), searchedText: searchText.trim() });
    } catch (searchFailure) {
      setOutcome({ kind: 'failed', message: describeFailure(searchFailure, 'The search did not work.') });
    } finally {
      setIsSearching(false);
    }
  }

  async function act(ticket: SnowTicketSummary, ticketAction: (ticket: SnowTicketSummary) => Promise<string | void>): Promise<void> {
    setBusyTicketNumber(ticket.number);
    setActionMessage(null);
    try {
      const resultText = await ticketAction(ticket);
      if (resultText) setActionMessage({ isError: false, text: resultText });
    } catch (actionFailure) {
      setActionMessage({ isError: true, text: describeFailure(actionFailure, `${ticket.number} could not be read.`) });
    } finally {
      setBusyTicketNumber(null);
    }
  }

  return {
    isSearching, outcome, busyTicketNumber, actionMessage, search,
    saveAsIs: (ticket: SnowTicketSummary) => void act(ticket, onSaveAsIs),
    editFirst: (ticket: SnowTicketSummary) => void act(ticket, onEditFirst),
  };
}

/** "Make a template from an existing change / task". */
export default function SnowTicketFinder(props: SnowTicketFinderProps) {
  const searchFieldId = useId();
  const ticketLabel = TICKET_LABEL_BY_KIND[props.ticketKind];
  const [searchText, setSearchText] = useState('');
  const finder = useTicketFinder(props);
  const { outcome } = finder;

  function submitSearch(submitEvent: FormEvent) {
    submitEvent.preventDefault();
    if (searchText.trim() !== '') void finder.search(searchText);
  }

  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>{`Make a template from an existing ${ticketLabel}`}</h3>
      <p className={styles.hint}>Find it, then save it as a template just as it is — or open it, adjust it, and save that.</p>
      <form onSubmit={submitSearch}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={searchFieldId}>{`Find a ${ticketLabel}`}</label>
          <input id={searchFieldId} className={styles.inputField} value={searchText} placeholder={PLACEHOLDER_BY_KIND[props.ticketKind]}
            disabled={finder.isSearching} onChange={(changeEvent) => setSearchText(changeEvent.target.value)} />
        </div>
        <div className={styles.buttonRow}>
          <button type="submit" className={styles.secondaryButton} disabled={finder.isSearching || searchText.trim() === ''}>{finder.isSearching ? 'Searching…' : 'Search'}</button>
        </div>
      </form>
      {outcome.kind === 'failed' ? <p className={styles.errorText} role="alert">{outcome.message}</p> : null}
      {outcome.kind === 'results' && outcome.tickets.length === 0 ? <p className={styles.hint}>{`Nothing matches “${outcome.searchedText}”.`}</p> : null}
      {outcome.kind === 'results' && outcome.tickets.length > 0 ? (
        <ul className={styles.itemList} aria-label={`Found ${ticketLabel}s`}>
          {outcome.tickets.map((ticket) => (
            <TicketResult key={ticket.number} ticket={ticket} isBusy={finder.busyTicketNumber !== null}
              onSaveAsIs={() => finder.saveAsIs(ticket)} onEditFirst={() => finder.editFirst(ticket)} />
          ))}
        </ul>
      ) : null}
      {finder.busyTicketNumber ? <p className={styles.hint} role="status">{`Reading ${finder.busyTicketNumber}…`}</p> : null}
      {finder.actionMessage ? (
        <p className={finder.actionMessage.isError ? styles.errorText : styles.successText} role={finder.actionMessage.isError ? 'alert' : 'status'}>{finder.actionMessage.text}</p>
      ) : null}
    </div>
  );
}
