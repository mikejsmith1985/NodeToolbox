// CheckPicksStep.tsx — "Check your picks": every pick a template or copied change filled in, on one screen (B2).
//
// On the template express lane the details, planning and task screens are passed by. This screen shows what they hold
// so nothing goes into ServiceNow unseen, and each group's "Edit" opens its own screen with a way straight back here.

import type { SnowChoiceOptionMap } from '../../../views/SnowHub/hooks/useSnowChoiceOptions.ts';
import { buildPickSections, type PickSection } from '../checkPicksSummary.ts';
import type { ChangeStepProps } from '../changeWizardSession.ts';
import styles from '../ChangeWizard.module.css';
import ReleaseDetailsCard from './ReleaseDetailsCard.tsx';

/** The screen also shows list picks by their ServiceNow labels. */
export interface CheckPicksStepProps extends ChangeStepProps {
  choiceOptions: SnowChoiceOptionMap;
}

/** One group of picks, with the way to its own screen. */
function PickGroup({ section, onEdit }: { section: PickSection; onEdit: () => void }) {
  return (
    <section className={styles.card} aria-label={section.heading}>
      <div className={styles.buttonRow}>
        <h3 className={styles.cardTitle}>{section.heading}</h3>
        <button type="button" className={styles.secondaryButton} aria-label={`Edit ${section.heading.toLowerCase()}`} onClick={onEdit}>Edit</button>
      </div>
      {section.rows.length === 0 ? <p className={styles.hint}>Nothing picked yet.</p> : (
        <table className={styles.gridTable}>
          <tbody>
            {section.rows.map((row, rowIndex) => (
              <tr key={`${row.label}-${rowIndex}`}>
                <th scope="row">{row.label}</th>
                <td>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** "Check your picks": every filled-in pick, grouped, each group one click from its own screen. */
export default function CheckPicksStep({ crg, goToStep, choiceOptions }: CheckPicksStepProps) {
  return (
    <div>
      <p className={styles.stepIntro}>These were filled in for you. Check them, then press Next. Use Edit to change any of them.</p>
      {/* First, because it is the one thing here to do; everything below is only to check. */}
      <ReleaseDetailsCard crg={crg} />
      {buildPickSections(crg.state, choiceOptions).map((section) => (
        <PickGroup key={section.stepId} section={section} onEdit={() => goToStep(section.stepId, { shouldReturnHere: true })} />
      ))}
    </div>
  );
}
