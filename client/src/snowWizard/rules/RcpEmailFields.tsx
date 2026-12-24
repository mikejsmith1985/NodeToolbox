// RcpEmailFields.tsx — The approval email's wording: the email itself, the questions added for other nights, and who else
// it goes to. The {{names}} are listed beside it, because they are the only part that must stay spelled as it is.

import { useId } from 'react';

import { RCP_EMAIL_PLACEHOLDERS } from '../../views/SnowHub/rcp/rcpEmailTemplate.ts';
import type { RcpPolicy } from '../../views/SnowHub/rcp/rcpPolicyTypes.ts';
import styles from '../change/ChangeWizard.module.css';
import type { RcpPolicyFieldsProps } from './RcpRuleFields.tsx';

const EMAIL_ROWS = 18;
const QUESTION_ROWS = 6;

/** The approval email's boxes. */
export default function RcpEmailFields({ policy, onChange }: RcpPolicyFieldsProps) {
  const templateFieldId = useId();
  const questionsFieldId = useId();
  const ownerFieldId = useId();
  const setEmail = (update: Partial<RcpPolicy['email']>) => onChange({ ...policy, email: { ...policy.email, ...update } });
  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>The approval email</h3>
      <p className={styles.hint}>
        {'The Wizard fills in each {{name}} from the change. Copilot writes each [WRITE: …]. The email always goes to the CI owner\'s director or manager.'}
      </p>
      <label className={styles.fieldLabel} htmlFor={templateFieldId}>The email</label>
      <textarea id={templateFieldId} className={styles.textArea} rows={EMAIL_ROWS} value={policy.email.template}
        onChange={(changeEvent) => setEmail({ template: changeEvent.target.value })} />
      <details className={styles.moreOptions}>
        <summary>The names you can use</summary>
        <ul className={styles.hint}>
          {RCP_EMAIL_PLACEHOLDERS.map((placeholder) => <li key={placeholder.name}><strong>{`{{${placeholder.name}}}`}</strong>{` — ${placeholder.meaning}`}</li>)}
        </ul>
      </details>
      <label className={styles.fieldLabel} htmlFor={questionsFieldId}>Extra questions when the work is not on an allowed night</label>
      <textarea id={questionsFieldId} className={styles.textArea} rows={QUESTION_ROWS} value={policy.email.otherNightQuestions}
        onChange={(changeEvent) => setEmail({ otherNightQuestions: changeEvent.target.value })} />
      <label className={styles.fieldLabel} htmlFor={ownerFieldId}>Also send it to this process owner (optional)</label>
      <input id={ownerFieldId} type="text" className={styles.inputField} value={policy.email.processOwnerName}
        onChange={(changeEvent) => setEmail({ processOwnerName: changeEvent.target.value })} />
    </div>
  );
}
