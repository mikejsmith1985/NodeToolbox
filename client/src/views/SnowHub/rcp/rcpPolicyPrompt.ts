// rcpPolicyPrompt.ts — The Copilot prompt that turns Change Management's new rules into settings the app can read.
//
// When the restricted change period's rules change, they arrive as an announcement or a web page, not as settings. The user
// pastes that text; Copilot gets it with the settings in force and the exact format, and answers with the same settings,
// updated. Its answer only fills in the settings screen: the user sees what changed and saves it, or does not.

import { RCP_EMAIL_PLACEHOLDERS, REQUIRED_EMAIL_PLACEHOLDERS } from './rcpEmailTemplate.ts';
import { RCP_POLICY_SECTIONS, writeRcpPolicyText } from './rcpPolicyText.ts';
import { RCP_EXTRA_RULE_FIELDS, type RcpPolicy } from './rcpPolicyTypes.ts';

/** What each part of the settings means and the values it takes, so nothing has to be guessed. */
function buildFormatRules(): string[] {
  return [
    'What each part means:',
    `- ${RCP_POLICY_SECTIONS.period}: when the rules apply. Days are YYYY-MM-DD. "First day: none" means they already apply. `
      + '"Ends at" is the time on the last day, 24-hour clock, Central Time, or none.',
    `- ${RCP_POLICY_SECTIONS.window}: the nights work may start (Mon, Tue, Wed, Thu, Fri, Sat, Sun) and the hours, 24-hour clock, `
      + 'Central Time. When "To" is earlier than "From", the work may run past midnight into the next morning.',
    `- ${RCP_POLICY_SECTIONS.director}: "Requested By" on the change must be the Director-level owner of the system.`,
    `- ${RCP_POLICY_SECTIONS.approval}: that Director's approval must be attached, as one of the file types listed.`,
    `- ${RCP_POLICY_SECTIONS.justification}: what the change's justification must explain. One "Point:" line for each: what it must explain, `
      + 'then |, then words that show it was explained, separated by commas. Give several short words people really use.',
    `- ${RCP_POLICY_SECTIONS.leadTime}: how many business days before it starts a change at these risk levels must be submitted.`,
    `- ${RCP_POLICY_SECTIONS.extraRule}: any rule that does not fit a part above. Repeat this part for each such rule. "Field" is the `
      + `box the app reads for the words: ${Object.values(RCP_EXTRA_RULE_FIELDS).join(', ')}. When the app cannot check the rule by `
      + 'finding words in one of those boxes, write "Field: person confirms" and "Words: none", and the person is asked to confirm it.',
    `- ${RCP_POLICY_SECTIONS.email}: the approval email. Its first line names the process owner, or none. The rest is the email itself, starting `
      + 'with its "Subject:" line.',
    `- ${RCP_POLICY_SECTIONS.emailQuestions}: extra questions the email asks only when the work is not on an allowed night, or none.`,
    '',
    'In the email, {{name}} is filled in by the app from the change. These are the only names it knows:',
    ...RCP_EMAIL_PLACEHOLDERS.map((placeholder) => `- {{${placeholder.name}}}: ${placeholder.meaning}`),
    `The email must use ${REQUIRED_EMAIL_PLACEHOLDERS.map((name) => `{{${name}}}`).join(' and ')}. It is addressed to the CI owner's director or `
      + 'manager, never to the CI owner.',
    'Write [WRITE: what to write] where the sender must write something about their own change.',
  ];
}

/** The prompt: the new rules, the settings in force, what each part means, and the reply to give. */
export function buildRcpPolicyPrompt(newRulesText: string, policy: RcpPolicy): string {
  return [
    'Change Management has changed the rules for the Restricted Change Period (RCP). Update my app\'s settings to match the new rules.',
    '',
    'The new rules, exactly as I received them:',
    '"""',
    newRulesText.trim(),
    '"""',
    '',
    'My app\'s settings now:',
    writeRcpPolicyText(policy),
    '',
    ...buildFormatRules(),
    '',
    'How to do it:',
    '- Change only what the new rules change. Keep every other line exactly as it is.',
    '- When the new rules drop a rule, set its "On:" to No. Do not delete its part.',
    '- Every requirement in the new rules must end up somewhere. If it fits no part, add an extra rule for it.',
    '- Change the email only when the new rules change the email.',
    '- Never invent a date, time, number or requirement. If something is unclear, keep the setting as it is now and say so in one line after the code block.',
    '- Do not ask me questions first.',
    '',
    'Reply with the WHOLE updated settings in one code block, in the same format as above, from '
      + `=== ${RCP_POLICY_SECTIONS.period} === to === ${RCP_POLICY_SECTIONS.end} ===. Keep each === heading === on its own line, with no bold and no bullets.`,
  ].join('\n');
}
