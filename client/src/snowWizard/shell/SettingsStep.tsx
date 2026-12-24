// SettingsStep.tsx — Wizard Settings: the ServiceNow and Jira addresses, and the relay bookmark to drag to the bookmarks
// bar, and the way in to the restricted change period rules. Saving reconnects whichever address changed, which is the live check that it works.

import { useState } from 'react';

import RcpRulesEditor from '../rules/RcpRulesEditor.tsx';
import BookmarkInstall from './BookmarkInstall.tsx';
import type { SaveAddressResult } from './wizardSettings.ts';
import { describeRcpPeriod } from '../../views/SnowHub/rcp/rcpRules.ts';
import { readRcpPolicyInForce } from '../../views/SnowHub/rcp/rcpPolicy.ts';
import styles from './WizardShell.module.css';

interface SettingsStepProps {
  snowUrl: string;
  jiraUrl: string;
  appVersion: string;
  onSaveSnowUrl: (addressText: string) => SaveAddressResult;
  onSaveJiraUrl: (addressText: string) => SaveAddressResult;
  onClose: () => void;
}

function describeSave(systemLabel: string, saveResult: SaveAddressResult, wasChanged: boolean): string {
  if (!saveResult.isSaved) return `${systemLabel}: ${saveResult.problem ?? 'not saved.'}`;
  return wasChanged ? `${systemLabel}: saved — reconnecting.` : `${systemLabel}: saved.`;
}

/** What the restricted change period rules are now, in one line, and the button that opens them. */
function RulesSummary({ onOpenRules }: { onOpenRules: () => void }) {
  const { policy, savedAtIso } = readRcpPolicyInForce();
  const sourceText = savedAtIso === null ? 'These are the rules built into this Wizard.' : 'They were changed in this browser.';
  return (
    <>
      <h3 className={styles.fieldLabel}>Restricted change period rules</h3>
      <p className={styles.hint}>{`${policy.isEnabled ? `On, ${describeRcpPeriod(policy)}.` : 'Switched off.'} ${sourceText}`}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton} onClick={onOpenRules}>Change the dates, rules or approval email</button>
      </div>
    </>
  );
}

/** The Settings screen. */
export default function SettingsStep({ snowUrl, jiraUrl, appVersion, onSaveSnowUrl, onSaveJiraUrl, onClose }: SettingsStepProps) {
  const [snowAddressText, setSnowAddressText] = useState(snowUrl);
  const [jiraAddressText, setJiraAddressText] = useState(jiraUrl);
  const [statusMessage, setStatusMessage] = useState('');
  const [isRulesOpen, setIsRulesOpen] = useState(false);

  function handleSave() {
    const snowResult = onSaveSnowUrl(snowAddressText);
    const jiraResult = onSaveJiraUrl(jiraAddressText);
    setStatusMessage([
      describeSave('ServiceNow', snowResult, snowResult.address !== snowUrl),
      describeSave('Jira', jiraResult, jiraResult.address !== jiraUrl),
    ].join(' '));
  }

  if (isRulesOpen) return <RcpRulesEditor onClose={() => setIsRulesOpen(false)} />;

  return (
    <section className={styles.card} aria-labelledby="settings-heading">
      <h2 id="settings-heading" className={styles.cardTitle}>Settings</h2>

      <h3 className={styles.fieldLabel}>The SNow Wizard bookmark</h3>
      <BookmarkInstall />

      <label className={styles.fieldLabel} htmlFor="wizard-snow-address">ServiceNow address</label>
      <input id="wizard-snow-address" type="url" className={styles.inputField} value={snowAddressText}
        onChange={(changeEvent) => setSnowAddressText(changeEvent.target.value)} />
      <label className={styles.fieldLabel} htmlFor="wizard-jira-address">Jira address</label>
      <input id="wizard-jira-address" type="url" className={styles.inputField} value={jiraAddressText}
        onChange={(changeEvent) => setJiraAddressText(changeEvent.target.value)} />
      <div className={styles.actions}>
        <button type="button" className={styles.primaryButton} onClick={handleSave}>Save addresses</button>
        <button type="button" className={styles.secondaryButton} onClick={onClose}>Back</button>
      </div>
      {statusMessage && <p role="status" className={styles.hint}>{statusMessage}</p>}
      <RulesSummary onOpenRules={() => setIsRulesOpen(true)} />
      <p className={styles.hint}>SNow Wizard {appVersion}</p>
    </section>
  );
}
