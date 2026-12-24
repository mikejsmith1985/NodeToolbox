// RcpRulesExchange.tsx — The two ways new rules come in without typing them: Copilot turns Change Management's
// announcement into settings, or a teammate sends theirs. And the way out: the settings in use as text or a file.
//
// Both ways in use the same text format and the same reader, and both only fill in the boxes below: the user sees what
// changed and saves it.

import { useId, useState, type ChangeEvent } from 'react';

import { writeRcpPolicyText } from '../../views/SnowHub/rcp/rcpPolicyText.ts';
import { buildRcpPolicyPrompt } from '../../views/SnowHub/rcp/rcpPolicyPrompt.ts';
import type { RcpPolicy } from '../../views/SnowHub/rcp/rcpPolicyTypes.ts';
import { downloadPromptFile, type PromptFile } from '../../utils/downloadPromptFile.ts';
import styles from '../change/ChangeWizard.module.css';
import PromptRound from '../change/PromptRound.tsx';
import CopyButton from '../shell/CopyButton.tsx';

/** The file the settings are shared as. */
export const RCP_RULES_FILE_NAME = 'restricted-period-rules.txt';
const NEW_RULES_ROWS = 8;
const UNREADABLE_FILE_MESSAGE = 'That file could not be read. Try choosing it again.';

/** Reads settings text into the boxes and says what happened. */
type ReadSettingsText = (text: string) => string;

/** Paste the new rules, send the prompt, paste Copilot's answer. */
export function CopilotRulesRound({ policy, onReadText }: { policy: RcpPolicy; onReadText: ReadSettingsText }) {
  const newRulesFieldId = useId();
  const [newRulesText, setNewRulesText] = useState('');
  // Kept from when the new rules were typed: reading the answer changes the boxes, and must not change the prompt.
  const [promptText, setPromptText] = useState('');
  function handleNewRules(nextText: string) {
    setNewRulesText(nextText);
    setPromptText(nextText.trim() === '' ? '' : buildRcpPolicyPrompt(nextText, policy));
  }
  return (
    <details className={styles.card}>
      <summary className={styles.cardTitle}>Got new rules? Let Copilot fill this in</summary>
      <label className={styles.fieldLabel} htmlFor={newRulesFieldId}>Paste the new rules from Change Management</label>
      <p className={styles.hint}>Paste the whole email or page, as it is. A new approval email can go in here too.</p>
      <textarea id={newRulesFieldId} className={styles.textArea} rows={NEW_RULES_ROWS} value={newRulesText} onChange={(changeEvent) => handleNewRules(changeEvent.target.value)} />
      {promptText === '' ? null : (
        <PromptRound promptText={promptText} fileLabel="new restricted period rules" readButtonLabel="Fill in the rules" onReadReply={onReadText} />
      )}
    </details>
  );
}

interface ShareRulesProps {
  policy: RcpPolicy;
  onReadText: ReadSettingsText;
  /** How the file reaches the user; defaults to a browser download. */
  saveFile?: (file: PromptFile) => void;
}

/** Send the settings to teammates, or bring in the ones a teammate sent. */
export function ShareRules({ policy, onReadText, saveFile = downloadPromptFile }: ShareRulesProps) {
  const pasteFieldId = useId();
  const fileFieldId = useId();
  const settingsFieldId = useId();
  const [pastedText, setPastedText] = useState('');
  const [statusText, setStatusText] = useState('');
  const settingsText = writeRcpPolicyText(policy);

  function readText(text: string) {
    setStatusText(onReadText(text));
    setPastedText('');
  }
  function readFile(changeEvent: ChangeEvent<HTMLInputElement>) {
    const chosenFile = changeEvent.target.files?.[0];
    changeEvent.target.value = '';
    if (chosenFile) chosenFile.text().then(readText, () => setStatusText(UNREADABLE_FILE_MESSAGE));
  }

  return (
    <details className={styles.card}>
      <summary className={styles.cardTitle}>Share these rules, or use a teammate&apos;s</summary>
      <p className={styles.hint}>The rules are kept in this browser only. Send them to your team, and each person brings them in here.</p>
      <label className={styles.fieldLabel} htmlFor={settingsFieldId}>The rules as text</label>
      <textarea id={settingsFieldId} className={styles.textArea} readOnly value={settingsText} />
      <div className={styles.buttonRow}>
        <CopyButton text={settingsText} label="Copy the rules" fallbackTargetId={settingsFieldId} />
        <button type="button" className={styles.secondaryButton}
          onClick={() => saveFile({ fileName: RCP_RULES_FILE_NAME, blob: new Blob([settingsText], { type: 'text/plain' }) })}>
          Save the rules to a file
        </button>
      </div>
      <label className={styles.fieldLabel} htmlFor={pasteFieldId}>Paste rules a teammate sent you</label>
      <textarea id={pasteFieldId} className={styles.textArea} value={pastedText} onChange={(changeEvent) => setPastedText(changeEvent.target.value)}
        onPaste={(pasteEvent) => {
          const clipboardText = pasteEvent.clipboardData.getData('text');
          if (pastedText.trim() !== '' || clipboardText.trim() === '') return;
          pasteEvent.preventDefault();
          readText(clipboardText);
        }} />
      {pastedText.trim() === '' ? null : (
        <div className={styles.buttonRow}><button type="button" className={styles.secondaryButton} onClick={() => readText(pastedText)}>Use these rules</button></div>
      )}
      <label className={styles.fieldLabel} htmlFor={fileFieldId}>Or choose the file they sent</label>
      <input id={fileFieldId} type="file" accept=".txt,text/plain" onChange={readFile} />
      {statusText ? <p className={styles.hint} role="status">{statusText}</p> : null}
    </details>
  );
}
