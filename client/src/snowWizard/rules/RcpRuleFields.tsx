// RcpRuleFields.tsx — The boxes for the restricted change period: its dates, each built-in rule with its switch, and the
// extra rules. Every box edits the settings being changed; nothing is saved here.

import { useId, useState, type ReactNode } from 'react';

import { readWordList } from '../../views/SnowHub/rcp/rcpPolicyText.ts';
import {
  RCP_EXTRA_RULE_FIELDS, RCP_WEEKDAYS, type RcpExtraRule, type RcpExtraRuleField, type RcpPolicy, type RcpTextPoint, type RcpWeekday,
} from '../../views/SnowHub/rcp/rcpPolicyTypes.ts';
import { RCP_RULE_TITLES } from '../../views/SnowHub/rcp/rcpRules.ts';
import styles from '../change/ChangeWizard.module.css';

export interface RcpPolicyFieldsProps {
  policy: RcpPolicy;
  onChange: (nextPolicy: RcpPolicy) => void;
}

const PERSON_CONFIRMS_VALUE = 'personConfirms';
const EMPTY_EXTRA_RULE: RcpExtraRule = { title: '', isOn: true, field: null, words: [], instruction: '' };

/** One labelled box. */
function InputField({ label, value, type = 'text', onChange }: { label: string; value: string; type?: 'text' | 'date' | 'time' | 'number'; onChange: (value: string) => void }) {
  const fieldId = useId();
  return (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={fieldId}>{label}</label>
      <input id={fieldId} type={type} className={styles.inputField} value={value} onChange={(changeEvent) => onChange(changeEvent.target.value)} />
    </div>
  );
}

/** A box holding a list separated by commas. What is typed stays as typed, so a comma can be typed at the end. */
function WordListField({ label, words, onChange }: { label: string; words: readonly string[]; onChange: (words: string[]) => void }) {
  const [typedText, setTypedText] = useState(words.join(', '));
  // Settings pasted in from Copilot or a teammate replace the list, and then what was typed no longer matches it.
  const isTypedTextCurrent = readWordList(typedText).join() === words.join();
  return (
    <InputField label={label} value={isTypedTextCurrent ? typedText : words.join(', ')}
      onChange={(nextText) => { setTypedText(nextText); onChange(readWordList(nextText)); }} />
  );
}

/** One tick box with its words beside it. */
function TickField({ label, isTicked, onChange }: { label: string; isTicked: boolean; onChange: (isTicked: boolean) => void }) {
  return (
    <label className={styles.checkboxRow}>
      <input type="checkbox" checked={isTicked} onChange={(changeEvent) => onChange(changeEvent.target.checked)} />
      {label}
    </label>
  );
}

/** One rule: its switch, and its boxes while it is on. */
function RuleCard({ title, isOn, onSwitch, children }: { title: string; isOn: boolean; onSwitch: (isOn: boolean) => void; children?: ReactNode }) {
  return (
    <div className={styles.card} role="group" aria-label={title}>
      <TickField label={title} isTicked={isOn} onChange={onSwitch} />
      {isOn ? children : <p className={styles.hint}>Switched off. Nobody is asked for this.</p>}
    </div>
  );
}

/** When the rules apply: the switch for all of them, and the first and last day. */
export function PeriodFields({ policy, onChange }: RcpPolicyFieldsProps) {
  return (
    <div className={styles.card}>
      <h3 className={styles.cardTitle}>When the rules apply</h3>
      <TickField label="Check Production changes against the rules during this period" isTicked={policy.isEnabled} onChange={(isEnabled) => onChange({ ...policy, isEnabled })} />
      <div className={styles.fieldRow}>
        <InputField label="First day (leave empty if it has started)" type="date" value={policy.firstDayIso} onChange={(firstDayIso) => onChange({ ...policy, firstDayIso })} />
        <InputField label="Last day" type="date" value={policy.lastDayIso} onChange={(lastDayIso) => onChange({ ...policy, lastDayIso })} />
        <InputField label="Ends at, on the last day (Central time)" type="time" value={policy.lastDayEndTime} onChange={(lastDayEndTime) => onChange({ ...policy, lastDayEndTime })} />
      </div>
      <p className={styles.hint}>The checks stop by themselves after the last day. The end time is only quoted in the approval email.</p>
    </div>
  );
}

function WindowRule({ policy, onChange }: RcpPolicyFieldsProps) {
  const windowRule = policy.window;
  const setWindow = (update: Partial<RcpPolicy['window']>) => onChange({ ...policy, window: { ...windowRule, ...update } });
  const toggleNight = (night: RcpWeekday, isTicked: boolean) => setWindow({
    nights: RCP_WEEKDAYS.filter((weekday) => (weekday === night ? isTicked : windowRule.nights.includes(weekday))),
  });
  return (
    <RuleCard title={RCP_RULE_TITLES.window} isOn={windowRule.isOn} onSwitch={(isOn) => setWindow({ isOn })}>
      <p className={styles.fieldLabel}>Work may start on these nights</p>
      <div className={styles.choiceRow}>
        {RCP_WEEKDAYS.map((weekday) => (
          <TickField key={weekday} label={weekday} isTicked={windowRule.nights.includes(weekday)} onChange={(isTicked) => toggleNight(weekday, isTicked)} />
        ))}
      </div>
      <div className={styles.fieldRow}>
        <InputField label="Work may start from (Central time)" type="time" value={windowRule.startTime} onChange={(startTime) => setWindow({ startTime })} />
        <InputField label="Work must end by (Central time)" type="time" value={windowRule.endTime} onChange={(endTime) => setWindow({ endTime })} />
      </div>
      <p className={styles.hint}>An end time earlier than the start time means the next morning.</p>
    </RuleCard>
  );
}

function JustificationRule({ policy, onChange }: RcpPolicyFieldsProps) {
  const { points } = policy.justification;
  const setPoints = (nextPoints: RcpTextPoint[]) => onChange({ ...policy, justification: { ...policy.justification, points: nextPoints } });
  const updatePoint = (pointIndex: number, update: Partial<RcpTextPoint>) => setPoints(points.map((point, index) => (index === pointIndex ? { ...point, ...update } : point)));
  return (
    <RuleCard title={RCP_RULE_TITLES.justification} isOn={policy.justification.isOn} onSwitch={(isOn) => onChange({ ...policy, justification: { ...policy.justification, isOn } })}>
      <p className={styles.hint}>
        {'The Wizard looks for any of the words. {{last day short}} and {{last month short}} follow the last day above, such as Jan 19 and Jan.'}
      </p>
      {points.map((point, pointIndex) => (
        <div key={pointIndex} className={styles.fieldRow}>
          <InputField label={`${pointIndex + 1}. It must explain`} value={point.label} onChange={(label) => updatePoint(pointIndex, { label })} />
          <WordListField label={`Words that show it (${pointIndex + 1}), with commas`} words={point.words} onChange={(words) => updatePoint(pointIndex, { words })} />
          <div className={styles.buttonRow}>
            <button type="button" className={styles.secondaryButton} onClick={() => setPoints(points.filter((_point, index) => index !== pointIndex))}>{`Remove ${pointIndex + 1}`}</button>
          </div>
        </div>
      ))}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} onClick={() => setPoints([...points, { label: '', words: [] }])}>Add something it must explain</button>
      </div>
    </RuleCard>
  );
}

function LeadTimeRule({ policy, onChange }: RcpPolicyFieldsProps) {
  const setLeadTime = (update: Partial<RcpPolicy['leadTime']>) => onChange({ ...policy, leadTime: { ...policy.leadTime, ...update } });
  return (
    <RuleCard title={RCP_RULE_TITLES.leadTime} isOn={policy.leadTime.isOn} onSwitch={(isOn) => setLeadTime({ isOn })}>
      <div className={styles.fieldRow}>
        <InputField label="Business days of notice" type="number" value={Number.isNaN(policy.leadTime.businessDays) ? '' : String(policy.leadTime.businessDays)}
          onChange={(dayText) => setLeadTime({ businessDays: Number.parseInt(dayText, 10) })} />
        <WordListField label="For these risk levels, with commas" words={policy.leadTime.riskLevels} onChange={(riskLevels) => setLeadTime({ riskLevels })} />
      </div>
    </RuleCard>
  );
}

/** The rules every install starts with. */
export function BuiltInRuleFields({ policy, onChange }: RcpPolicyFieldsProps) {
  return (
    <>
      <WindowRule policy={policy} onChange={onChange} />
      <RuleCard title={RCP_RULE_TITLES.director} isOn={policy.director.isOn} onSwitch={(isOn) => onChange({ ...policy, director: { isOn } })}>
        <p className={styles.hint}>Requested By must be the owner of the system (configuration item).</p>
      </RuleCard>
      <RuleCard title={RCP_RULE_TITLES.approval} isOn={policy.approval.isOn} onSwitch={(isOn) => onChange({ ...policy, approval: { ...policy.approval, isOn } })}>
        <WordListField label="File types that count, with commas" words={policy.approval.fileTypes}
          onChange={(fileTypes) => onChange({ ...policy, approval: { ...policy.approval, fileTypes } })} />
      </RuleCard>
      <JustificationRule policy={policy} onChange={onChange} />
      <LeadTimeRule policy={policy} onChange={onChange} />
    </>
  );
}

/** One extra rule: its name, what it asks for, and how it is checked. */
function ExtraRuleCard({ rule, ruleNumber, onChange, onRemove }: { rule: RcpExtraRule; ruleNumber: number; onChange: (rule: RcpExtraRule) => void; onRemove: () => void }) {
  const fieldSelectId = useId();
  return (
    <RuleCard title={rule.title || `Extra rule ${ruleNumber}`} isOn={rule.isOn} onSwitch={(isOn) => onChange({ ...rule, isOn })}>
      <InputField label="Name of the rule" value={rule.title} onChange={(title) => onChange({ ...rule, title })} />
      <InputField label="What it asks for" value={rule.instruction} onChange={(instruction) => onChange({ ...rule, instruction })} />
      <div className={styles.fieldRow}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor={fieldSelectId}>How it is checked</label>
          <select id={fieldSelectId} className={styles.selectField} value={rule.field ?? PERSON_CONFIRMS_VALUE}
            onChange={(changeEvent) => onChange({ ...rule, field: changeEvent.target.value === PERSON_CONFIRMS_VALUE ? null : changeEvent.target.value as RcpExtraRuleField })}>
            <option value={PERSON_CONFIRMS_VALUE}>A person confirms it</option>
            {Object.entries(RCP_EXTRA_RULE_FIELDS).map(([field, fieldLabel]) => <option key={field} value={field}>{`Look for words in: ${fieldLabel}`}</option>)}
          </select>
        </div>
        {rule.field === null ? null : <WordListField label="Words to look for, with commas" words={rule.words} onChange={(words) => onChange({ ...rule, words })} />}
      </div>
      <div className={styles.buttonRow}><button type="button" className={styles.secondaryButton} onClick={onRemove}>Remove this rule</button></div>
    </RuleCard>
  );
}

/** Rules beyond the built-in ones. */
export function ExtraRuleFields({ policy, onChange }: RcpPolicyFieldsProps) {
  const setRules = (extraRules: RcpExtraRule[]) => onChange({ ...policy, extraRules });
  return (
    <>
      {policy.extraRules.map((rule, ruleIndex) => (
        <ExtraRuleCard key={ruleIndex} rule={rule} ruleNumber={ruleIndex + 1}
          onChange={(nextRule) => setRules(policy.extraRules.map((existingRule, index) => (index === ruleIndex ? nextRule : existingRule)))}
          onRemove={() => setRules(policy.extraRules.filter((_rule, index) => index !== ruleIndex))} />
      ))}
      <div className={styles.buttonRow}>
        <button type="button" className={styles.secondaryButton} onClick={() => setRules([...policy.extraRules, EMPTY_EXTRA_RULE])}>Add another rule</button>
      </div>
    </>
  );
}
