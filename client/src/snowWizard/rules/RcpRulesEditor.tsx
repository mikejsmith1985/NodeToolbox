// RcpRulesEditor.tsx — Where the restricted change period's dates, rules and approval email are changed.
//
// Opened from the Wizard's Settings, and shown in Toolbox's Admin Hub. The boxes hold a copy: whether a change is typed,
// comes from Copilot or from a teammate, the screen lists what is different and nothing counts until "Save the rules".

import { useMemo, useState } from 'react';

import {
  BUILT_IN_RCP_POLICY, readRcpPolicyInForce, resetRcpPolicy, saveRcpPolicy,
} from '../../views/SnowHub/rcp/rcpPolicy.ts';
import { applyRcpPolicyText, findRcpPolicyProblems, listRcpPolicyChanges } from '../../views/SnowHub/rcp/rcpPolicyText.ts';
import type { RcpPolicy } from '../../views/SnowHub/rcp/rcpPolicyTypes.ts';
import styles from '../change/ChangeWizard.module.css';
import RcpEmailFields from './RcpEmailFields.tsx';
import { BuiltInRuleFields, ExtraRuleFields, PeriodFields } from './RcpRuleFields.tsx';
import { CopilotRulesRound, ShareRules } from './RcpRulesExchange.tsx';

interface RcpRulesEditorProps {
  /** Tells the screen around it that the settings in force changed. */
  onSaved?: () => void;
  /** Leaves the screen; absent where there is nowhere to go back to. */
  onClose?: () => void;
}

const NOT_SETTINGS_MESSAGE = 'No rules were found in that text. Copy the whole answer, from === PERIOD === to === END ===, and paste it again.';
const NOTHING_NEW_MESSAGE = 'Those rules are the same as the ones in the boxes, so nothing changed.';
const FILLED_IN_MESSAGE = 'The boxes below are filled in. Check what changed at the bottom, then save.';
const SAVE_REFUSED_MESSAGE = 'The browser would not save the rules, so nothing changed.';

/** Where the rules in force came from, in words. */
function describeSource(savedAtIso: string | null): string {
  if (savedAtIso === null) return 'These are the rules built into this version.';
  const savedDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Chicago' }).format(new Date(savedAtIso));
  return `These rules were changed in this browser on ${savedDay}. A later version with newer rules built in replaces them.`;
}

/** What is different from the saved rules, what still stops a save, and the save itself. */
function SaveCard({ changes, problems, statusText, canReset, onSave, onReset, onClose }: {
  changes: readonly string[];
  problems: readonly string[];
  statusText: string;
  canReset: boolean;
  onSave: () => void;
  onReset: () => void;
  onClose?: () => void;
}) {
  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>Save</h3>
      {changes.length === 0 ? <p className={styles.hint}>Nothing is different from the saved rules.</p> : (
        <>
          <p className={styles.fieldLabel}>What will change</p>
          <ul aria-label="What will change">{changes.map((changeText) => <li key={changeText}>{changeText}</li>)}</ul>
        </>
      )}
      {problems.length > 0 ? <ul className={styles.errorText} aria-label="Fix these before you save">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} disabled={changes.length === 0 || problems.length > 0} onClick={onSave}>Save the rules</button>
        {canReset ? <button type="button" className={styles.secondaryButton} onClick={onReset}>Put the built-in rules back</button> : null}
        {onClose ? <button type="button" className={styles.secondaryButton} onClick={onClose}>{changes.length === 0 ? 'Back' : 'Leave without saving'}</button> : null}
      </div>
      {statusText ? <p className={styles.successText} role="status">{statusText}</p> : null}
    </div>
  );
}

/** The restricted change period settings. */
export default function RcpRulesEditor({ onSaved, onClose }: RcpRulesEditorProps) {
  const [inForce, setInForce] = useState(() => readRcpPolicyInForce());
  const [policy, setPolicy] = useState<RcpPolicy>(inForce.policy);
  const [unusedLines, setUnusedLines] = useState<string[]>([]);
  const [statusText, setStatusText] = useState('');
  const changes = useMemo(() => listRcpPolicyChanges(inForce.policy, policy), [inForce.policy, policy]);

  function editPolicy(nextPolicy: RcpPolicy) {
    setPolicy(nextPolicy);
    setStatusText('');
  }

  /** Puts pasted settings in the boxes. Lines that could not be used are listed, so nothing goes missing unseen. */
  function readSettingsText(text: string): string {
    const reading = applyRcpPolicyText(text, policy);
    if (!reading.hasSettings) return NOT_SETTINGS_MESSAGE;
    setUnusedLines(reading.problems);
    const isDifferent = listRcpPolicyChanges(policy, reading.policy).length > 0;
    if (isDifferent) editPolicy(reading.policy);
    return isDifferent ? FILLED_IN_MESSAGE : NOTHING_NEW_MESSAGE;
  }

  function showInForce(message: string) {
    const nextInForce = readRcpPolicyInForce();
    setInForce(nextInForce);
    setPolicy(nextInForce.policy);
    setUnusedLines([]);
    setStatusText(message);
    onSaved?.();
  }

  function saveRules() {
    try {
      saveRcpPolicy(policy);
    } catch {
      setStatusText(SAVE_REFUSED_MESSAGE);
      return;
    }
    showInForce('Saved ✓ Every check and the approval email use these rules now, in this browser.');
  }

  function putBuiltInRulesBack() {
    resetRcpPolicy();
    showInForce('The built-in rules are back ✓');
  }

  return (
    <section aria-label="Restricted change period rules">
      <h2 className={styles.cardTitle}>Restricted change period rules</h2>
      <p className={styles.stepIntro}>{describeSource(inForce.savedAtIso)}</p>
      <CopilotRulesRound policy={policy} onReadText={readSettingsText} />
      <ShareRules policy={policy} onReadText={readSettingsText} />
      {unusedLines.length > 0 ? (
        <div className={styles.card} role="alert">
          <p className={styles.fieldLabel}>Check these by hand</p>
          <ul>{unusedLines.map((unusedLine, lineIndex) => <li key={lineIndex}>{unusedLine}</li>)}</ul>
        </div>
      ) : null}
      <PeriodFields policy={policy} onChange={editPolicy} />
      <h3 className={styles.cardTitle}>The rules</h3>
      <p className={styles.hint}>Untick a rule to switch it off.</p>
      <BuiltInRuleFields policy={policy} onChange={editPolicy} />
      <ExtraRuleFields policy={policy} onChange={editPolicy} />
      <RcpEmailFields policy={policy} onChange={editPolicy} />
      <SaveCard changes={changes} problems={findRcpPolicyProblems(policy)} statusText={statusText} onSave={saveRules} onReset={putBuiltInRulesBack} onClose={onClose}
        canReset={inForce.savedAtIso !== null || listRcpPolicyChanges(BUILT_IN_RCP_POLICY, inForce.policy).length > 0} />
    </section>
  );
}
