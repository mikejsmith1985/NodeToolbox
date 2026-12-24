// RcpRulesPanel.tsx — The Admin Hub switch for the temporary RCP production-change rules (GH #415).
//
// The restricted change period is not permanent, so its checklist can be turned off here; it also stops on its
// own after the period's last day, so nobody has to remember to switch it off. A Change Process Owner named
// here is added to the RCP approval request email beside the Director (GH #441); the template makes them
// optional ("and/or"), so nobody is named until someone is set here. The dates, the rules themselves and the email's
// wording are changed in the same editor the SNow Wizard's Settings uses, folded away below.

import { useState } from 'react';

import {
  readRcpProcessOwnerName,
  readRcpRulesEnabled,
  writeRcpProcessOwnerName,
  writeRcpRulesEnabled,
} from '../SnowHub/rcp/rcpApprovalEmail.ts';
import { describeRcpPeriod, describeRcpRules } from '../SnowHub/rcp/rcpRules.ts';
import RcpRulesEditor from '../../snowWizard/rules/RcpRulesEditor.tsx';
import styles from './AdminHubView.module.css';

/** The RCP rules switch, with what it does and when it ends. */
export function RcpRulesPanel(): React.JSX.Element {
  const [isEnabled, setIsEnabled] = useState(() => readRcpRulesEnabled());
  const [processOwnerName, setProcessOwnerName] = useState(() => readRcpProcessOwnerName());

  // Counts the switch and name changes made here, so the editor below reopens on the settings they saved.
  const [panelChangeCount, setPanelChangeCount] = useState(0);

  const handleToggle = (nextIsEnabled: boolean) => {
    writeRcpRulesEnabled(nextIsEnabled);
    setIsEnabled(nextIsEnabled);
    setPanelChangeCount((changeCount) => changeCount + 1);
  };

  const handleProcessOwnerChange = (nextProcessOwnerName: string) => {
    writeRcpProcessOwnerName(nextProcessOwnerName);
    setProcessOwnerName(nextProcessOwnerName);
    setPanelChangeCount((changeCount) => changeCount + 1);
  };

  const readSavedSettings = () => {
    setIsEnabled(readRcpRulesEnabled());
    setProcessOwnerName(readRcpProcessOwnerName());
  };

  return (
    <section className={styles.sectionCard}>
      <h2 className={styles.sectionTitle}>🗓️ RCP Production-Change Rules</h2>
      <p className={styles.adminDescription}>
        During the restricted change period ({describeRcpPeriod()}) Production changes must meet extra rules. When on,
        SNow Hub checks Production changes against these rules. The check stops by itself after the last day.
      </p>
      <ul className={styles.adminDescription} aria-label="The rules in force">
        {describeRcpRules().map((rule) => <li key={rule.title}><strong>{rule.title}</strong>{` — ${rule.passesWhen}`}</li>)}
      </ul>
      <label className={styles.fieldLabel}>
        <input checked={isEnabled} onChange={(changeEvent) => handleToggle(changeEvent.target.checked)} type="checkbox" />
        {' '}Check Production changes against the RCP rules
      </label>
      <label className={styles.fieldLabel} htmlFor="rcp-process-owner-name">
        Change Process Owner (optional — added to the approval email beside the Director only when named)
      </label>
      <input
        className={styles.inputField}
        id="rcp-process-owner-name"
        onChange={(changeEvent) => handleProcessOwnerChange(changeEvent.target.value)}
        type="text"
        value={processOwnerName}
      />
      <details>
        <summary>Change the dates, the rules or the approval email</summary>
        <RcpRulesEditor key={panelChangeCount} onSaved={readSavedSettings} />
      </details>
    </section>
  );
}
