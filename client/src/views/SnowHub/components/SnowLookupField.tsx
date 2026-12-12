// SnowLookupField — A typeahead search input that queries a ServiceNow reference table
// and lets the user pick a record by display name while capturing its sys_id internally.

import { useCallback, useEffect, useRef, useState } from 'react';

import { snowFetch } from '../../../services/snowApi.ts';
import type { SnowReference } from '../hooks/useCrgState.ts';
import { CheckIcon } from '../../../components/AppIcons/index.tsx';
import styles from './SnowLookupField.module.css';

// Milliseconds of idle time after the user stops typing before the search fires.
const DEBOUNCE_DELAY_MS = 300;
// Maximum number of suggestions shown beneath the input at one time.
const MAX_LOOKUP_RESULTS = 10;
// Show a persistent cue when enough results are present that the list likely needs scrolling.
const SCROLL_HINT_MIN_RESULTS = 6;
// Start searching as soon as the user types one meaningful character so CI lookups feel responsive.
const MIN_LOOKUP_SEARCH_LENGTH = 1;

/** Names of SNow tables that this component can search. */
export type SnowLookupTable = 'sys_user' | 'sys_user_group' | 'cmdb_ci';

interface SnowTableRecord {
  sys_id: { value: string } | string;
  name: { value: string; display_value?: string } | string;
}

interface SnowTableResponse {
  result: SnowTableRecord[];
}

interface SnowSingleRecordResponse {
  result: SnowTableRecord;
}

interface SnowLookupFieldProps {
  label: string;
  /** The SNow table to query (sys_user, sys_user_group, cmdb_ci). */
  tableName: SnowLookupTable;
  /** Currently selected reference — shows checkmark when sysId is populated. */
  value: SnowReference;
  onChange: (reference: SnowReference) => void;
  /** Whether the field is currently disabled (e.g. during form submission). */
  isDisabled?: boolean;
  /**
   * Off by default, so Toolbox behaves as before. The Wizard turns it on: when the user leaves the box with text typed
   * but nothing picked, it says so under the box (and picks the one match on its own when the search finds exactly one).
   */
  shouldWarnWhenUnpicked?: boolean;
  /** One short line of plain help shown under the box. */
  hint?: string;
  /** Replaces the default "Search <label>…" placeholder (useful when the label is long). */
  placeholder?: string;
}

/** The plain word for what each table holds, used in the "not chosen yet" message. */
const TABLE_NOUNS: Readonly<Record<SnowLookupTable, string>> = {
  sys_user: 'a person',
  sys_user_group: 'a group',
  cmdb_ci: 'a system',
};

/**
 * Extracts a plain string value from a SNow field that may be a raw string
 * or a { value, display_value } object (when sysparm_display_value=all is used).
 */
function extractDisplayName(raw: SnowTableRecord['name']): string {
  if (typeof raw === 'string') return raw;
  return raw.display_value ?? raw.value ?? '';
}

function extractSysId(raw: SnowTableRecord['sys_id']): string {
  if (typeof raw === 'string') return raw;
  return raw.value ?? '';
}

/**
 * SnowLookupField — Renders a text input that debounce-searches a SNow reference table.
 * Once a result is selected from the dropdown the sys_id is stored in `value.sysId` and
 * a small checkmark badge confirms the selection to the user.
 * Clearing the input resets the sysId so the field goes back to "unresolved" state.
 */
export function SnowLookupField({
  label,
  tableName,
  value,
  onChange,
  isDisabled = false,
  shouldWarnWhenUnpicked = false,
  hint,
  placeholder,
}: SnowLookupFieldProps) {
  const [inputText, setInputText] = useState<string>(value.displayName);
  const [suggestions, setSuggestions] = useState<SnowReference[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [isUnpickedWarningShown, setIsUnpickedWarningShown] = useState<boolean>(false);
  const [autoPickedName, setAutoPickedName] = useState<string>('');
  const latestTextRef = useRef<string>(value.displayName);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Keep the input text in sync if a parent clones a CHG and fills the value externally.
  useEffect(() => {
    let isCancelled = false;
    let syncInputTimeoutId: number | null = null;

    if (value.displayName) {
      syncInputTimeoutId = window.setTimeout(() => {
        setInputText(value.displayName);
      }, 0);
      return () => {
        if (syncInputTimeoutId !== null) {
          window.clearTimeout(syncInputTimeoutId);
        }
        isCancelled = true;
      };
    }

    if (!value.sysId) {
      syncInputTimeoutId = window.setTimeout(() => {
        setInputText('');
      }, 0);
      return () => {
        if (syncInputTimeoutId !== null) {
          window.clearTimeout(syncInputTimeoutId);
        }
        isCancelled = true;
      };
    }

    async function resolveDisplayNameBySysId(): Promise<void> {
      try {
        const encodedSysId = encodeURIComponent(value.sysId);
        const path = `/api/now/table/${tableName}/${encodedSysId}?sysparm_fields=sys_id,name&sysparm_display_value=all`;
        const response = await snowFetch(path) as SnowSingleRecordResponse;
        const resolvedReference = {
          sysId:       extractSysId(response.result.sys_id),
          displayName: extractDisplayName(response.result.name),
        };

        if (!isCancelled && resolvedReference.displayName) {
          setInputText(resolvedReference.displayName);
          onChangeRef.current(resolvedReference);
        }
      } catch {
        if (!isCancelled) setInputText(value.sysId);
      }
    }

    void resolveDisplayNameBySysId();

    return () => {
      if (syncInputTimeoutId !== null) {
        window.clearTimeout(syncInputTimeoutId);
      }
      isCancelled = true;
    };
  }, [tableName, value.displayName, value.sysId]);

  // Close the dropdown when the user clicks outside this component.
  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  /** Searches the table by name; a failed search is reported as "no matches" because the user can still type. */
  const findMatches = useCallback(
    async (searchText: string): Promise<SnowReference[]> => {
      setIsSearching(true);
      try {
        const encodedQuery = encodeURIComponent(`nameCONTAINS${searchText}`);
        const path = `/api/now/table/${tableName}?sysparm_query=${encodedQuery}&sysparm_fields=sys_id,name&sysparm_limit=${MAX_LOOKUP_RESULTS}`;
        const response = await snowFetch(path) as SnowTableResponse;
        return (response.result ?? []).map((record) => ({
          sysId:       extractSysId(record.sys_id),
          displayName: extractDisplayName(record.name),
        }));
      } catch {
        // A failed lookup is non-critical — the user can still type a manual value.
        return [];
      } finally {
        setIsSearching(false);
      }
    },
    [tableName],
  );

  const searchSnow = useCallback(
    async (searchText: string) => {
      if (searchText.trim().length < MIN_LOOKUP_SEARCH_LENGTH) {
        setSuggestions([]);
        setIsOpen(false);
        return;
      }
      const mapped = await findMatches(searchText);
      setSuggestions(mapped);
      setIsOpen(mapped.length > 0);
    },
    [findMatches],
  );

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const newText = event.target.value;
    setInputText(newText);
    latestTextRef.current = newText;
    setIsUnpickedWarningShown(false);
    setAutoPickedName('');

    // Clear the resolved reference whenever the user edits the text so the
    // checkmark disappears until they pick a new result from the dropdown.
    if (value.sysId) {
      onChange({ sysId: '', displayName: newText });
    }

    // Debounce the SNow search to avoid hammering the API on every keystroke.
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      void searchSnow(newText);
    }, DEBOUNCE_DELAY_MS);
  }

  /**
   * Leaving the box with text but no pick: look the text up once. A single match is picked for the user (they clearly
   * meant it); anything else gets a plain "not chosen yet" line, because typed-but-unpicked text looks finished and is not.
   */
  async function handleBlur(): Promise<void> {
    const typedText = inputText.trim();
    if (!shouldWarnWhenUnpicked || value.sysId || typedText === '') return;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const matches = await findMatches(typedText);
    // The user kept typing while the search ran: that newer text gets its own check on its own blur.
    if (latestTextRef.current.trim() !== typedText) return;
    if (matches.length === 1) {
      setInputText(matches[0].displayName);
      latestTextRef.current = matches[0].displayName;
      setSuggestions([]);
      setIsOpen(false);
      setAutoPickedName(matches[0].displayName);
      onChange(matches[0]);
      return;
    }
    setIsUnpickedWarningShown(true);
  }

  function handleSuggestionClick(suggestion: SnowReference) {
    latestTextRef.current = suggestion.displayName;
    setIsUnpickedWarningShown(false);
    setAutoPickedName('');
    setInputText(suggestion.displayName);
    setSuggestions([]);
    setIsOpen(false);
    onChange(suggestion);
  }

  const isResolved = Boolean(value.sysId);
  const isUnpicked = shouldWarnWhenUnpicked && !isResolved && inputText.trim() !== '';
  const shouldShowScrollHint = suggestions.length >= SCROLL_HINT_MIN_RESULTS;

  return (
    <div className={styles.lookupContainer} ref={containerRef}>
      <label className={styles.lookupLabel}>{label}</label>
      <div className={styles.inputWrapper}>
        <input
          type="text"
          className={`${styles.lookupInput} ${isResolved ? styles.resolved : ''}`}
          value={inputText}
          onChange={handleInputChange}
          onBlur={() => { void handleBlur(); }}
          disabled={isDisabled}
          placeholder={placeholder ?? `Search ${label}…`}
          aria-invalid={isUnpickedWarningShown || undefined}
          data-unpicked={isUnpicked ? 'true' : undefined}
          aria-label={label}
          aria-expanded={isOpen}
          aria-autocomplete="list"
          autoComplete="off"
        />
        {isSearching && <span className={styles.spinner} aria-hidden="true" />}
        {isResolved && !isSearching && (
          <span className={styles.checkmark} title="Record resolved" aria-label="resolved"><CheckIcon /></span>
        )}
        {isOpen && suggestions.length > 0 && (
          <div className={styles.suggestionDropdown}>
            <ul className={styles.suggestionList} role="listbox" aria-label={`${label} suggestions`}>
              {suggestions.map((suggestion) => (
                <li
                  key={suggestion.sysId}
                  className={styles.suggestionItem}
                  role="option"
                  aria-selected={suggestion.sysId === value.sysId}
                  onMouseDown={() => { handleSuggestionClick(suggestion); }}
                >
                  {suggestion.displayName}
                </li>
              ))}
            </ul>
            {shouldShowScrollHint ? (
              <p className={styles.scrollHint}>Scroll for more results</p>
            ) : null}
          </div>
        )}
      </div>
      {hint ? <p className={styles.lookupHint}>{hint}</p> : null}
      {isUnpickedWarningShown ? (
        <p className={styles.unpickedMessage} role="alert">Not chosen yet. Pick {TABLE_NOUNS[tableName]} from the list.</p>
      ) : null}
      {autoPickedName ? <p className={styles.autoPickedNote} role="status">Picked {autoPickedName}.</p> : null}
    </div>
  );
}
