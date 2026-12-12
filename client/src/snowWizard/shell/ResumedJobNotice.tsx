// ResumedJobNotice.tsx — The one line shown when a job opens where the user left it, with the way to begin again.

import styles from './WizardShell.module.css';

interface ResumedJobNoticeProps {
  /** "5 minutes ago"; when null nothing was picked up and nothing is shown. */
  resumedAgeText: string | null;
  onStartOver: () => void;
}

/** "Picked up where you left off (last used 5 minutes ago). Start over". */
export default function ResumedJobNotice({ resumedAgeText, onStartOver }: ResumedJobNoticeProps) {
  if (resumedAgeText === null) return null;
  return (
    <p className={styles.hint} role="note">
      {`Picked up where you left off (last used ${resumedAgeText}). `}
      <button type="button" className={styles.linkButton} onClick={onStartOver}>Start over</button>
    </p>
  );
}
