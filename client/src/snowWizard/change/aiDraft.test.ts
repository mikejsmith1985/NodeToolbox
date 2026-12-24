// aiDraft.test.ts — Proves the "Let AI write it" round asks only for the change's texts and turns a pasted reply into
// text suggestions, never touching a pick-from-a-list value.

import { describe, expect, it, vi } from 'vitest';

import {
  EMPTY_AI_DRAFT_ROUND_MEMORY, combineRoundFollowUps, readAiDraftReply, readAiDraftRound,
} from './aiDraft.ts';
import { BEST_GUESS_INSTRUCTION, STANDARD_DEPLOYMENT_LINES, buildAiDraftPrompt } from './aiDraftPrompt.ts';
import { ASSISTANT_MESSAGE_CHARACTER_LIMIT, measureAssistantMessage } from '../../utils/aiPromptParts.ts';
import type { CrgDraftState } from './changeDraft.ts';
import type { JiraEvidenceAttachment } from './jiraEvidence.ts';

/** A draft with one selected issue, its picks already made, and nothing written yet. */
function buildDraft(overrides: Partial<CrgDraftState> = {}): CrgDraftState {
  const issue = { key: 'ABC-1', fields: { summary: 'Fix login', status: { name: 'Done' }, issuetype: { name: 'Story' } } };
  const emptyEnvironment = { isEnabled: false, plannedStartDate: '', plannedEndDate: '' };
  return {
    fetchedIssues: [issue], selectedIssueKeys: new Set(['ABC-1']),
    generatedShortDescription: '', generatedDescription: '', generatedJustification: '', generatedRiskImpact: '',
    chgPlanningContent: { implementationPlan: '', backoutPlan: '', testPlan: '' },
    chgPlanningAssessment: { impact: '3', systemAvailabilityImplication: '', hasBeenTested: '', impactedPersonsAware: '', hasBeenPerformedPreviously: '', successProbability: '', canBeBackedOut: '' },
    chgBasicInfo: { category: 'Software', changeType: 'Normal', isExpedited: false, configItem: { displayName: 'Portal' }, assignmentGroup: { displayName: '' }, assignedTo: { displayName: '' } },
    relEnvironment: emptyEnvironment, prdEnvironment: emptyEnvironment, pfixEnvironment: emptyEnvironment,
    changeTasks: [],
    ...overrides,
  } as unknown as CrgDraftState;
}

const FULL_REPLY = [
  'SHORT_DESCRIPTION: Portal | deploy | login fix | 1.2 | PRD',
  'DESCRIPTION: Fixes login.',
  'IMPLEMENTATION_PLAN: 1. Deploy',
  'BACKOUT_PLAN: 1. Redeploy previous',
].join('\n');

describe('buildAiDraftPrompt', () => {
  it('gives the Jira details once, and every word of every issue — none is cut (GH #475)', () => {
    const longIssues = Array.from({ length: 6 }, (_unused, issueIndex) => ({
      key: `BIG-${issueIndex + 1}`, fields: { summary: `Big ${issueIndex + 1}`, description: 'd'.repeat(30_000), status: { name: 'Done' }, issuetype: { name: 'Story' } },
    }));
    const promptText = buildAiDraftPrompt(buildDraft({ fetchedIssues: longIssues, selectedIssueKeys: new Set(longIssues.map((issue) => issue.key)) } as Partial<CrgDraftState>));
    expect(promptText.split('[BIG-1] Big 1').length - 1).toBe(1);
    expect(promptText.split('d'.repeat(30_000)).length - 1).toBe(6);
    expect(promptText).toContain('BACKOUT_PLAN:');
  });

  it('asks for the seven texts from the chosen Jira work, giving the picks only as facts', () => {
    const promptText = buildAiDraftPrompt(buildDraft());
    expect(promptText).toContain('SHORT_DESCRIPTION:');
    expect(promptText).toContain('BACKOUT_PLAN:');
    expect(promptText).toContain('ABC-1');
    expect(promptText).toContain('Software');
    expect(promptText).not.toContain('PICK ');
  });

  it('gives the task timeline and the evidence on each issue, and says how the plans must use them', () => {
    const timedTask = {
      id: 'c1', name: '', createdAt: '', shortDescription: 'Deploy', description: 'Run job 12', assignmentGroup: { sysId: '', displayName: 'SCM' },
      assignedTo: { sysId: '', displayName: 'Pat' }, plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: 'implementation',
      durationEstimates: { implementationMinutes: '30', validationMinutes: '15', backoutMinutes: '20' },
    };
    const draft = buildDraft({
      fetchedIssues: [...buildDraft().fetchedIssues, { key: 'ABC-2', fields: { summary: 'Fix logout', status: { name: 'Done' }, issuetype: { name: 'Story' } } }],
      selectedIssueKeys: new Set(['ABC-1', 'ABC-2']),
      prdEnvironment: { isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00', configItem: { displayName: '' } },
      changeTasks: [timedTask],
    } as unknown as Partial<CrgDraftState>);
    const evidence = [{ issueKey: 'ABC-1', issueSummary: '', attachment: { filename: 'login-results.xlsx' } }] as unknown as JiraEvidenceAttachment[];
    const promptText = buildAiDraftPrompt(draft, evidence);
    expect(promptText).toContain('PRD: 2026-10-24T22:00 → 2026-10-25T01:00 (window: 3 hours)');
    expect(promptText).toContain('1. Deploy: 22:00 → 22:45 (implementation 30 minutes, validation 15 minutes, backout 20 minutes)');
    expect(promptText).toContain('Estimated durations (the CTASK estimates added up): implementation 30 min, validation 15 min, backout 20 min');
    expect(promptText).toContain('ABC-1: login-results.xlsx');
    expect(promptText).toContain('ABC-2: no files — no test evidence for this issue');
    expect(promptText).toContain('Never write "not estimated", "TBD" or "unknown" for a duration');
    expect(promptText).toContain('The Test Plan must name every Jira issue key above with the evidence file(s)');
  });
});

describe('readAiDraftReply', () => {
  it('turns each text in the reply into a suggestion', () => {
    const draftReply = readAiDraftReply(FULL_REPLY, buildDraft());
    expect(draftReply.isUsable).toBe(true);
    expect(draftReply.suggestions.map((suggestion) => suggestion.fieldLabel)).toEqual([
      'Short Description', 'Description', 'Implementation Plan', 'Backout Plan',
    ]);
  });

  it('writes accepted texts through the draft\'s own setters and nothing else', () => {
    const writers = { updateGeneratedField: vi.fn(), setChgPlanningContent: vi.fn() };
    readAiDraftReply(FULL_REPLY, buildDraft()).suggestions.forEach((suggestion) => suggestion.apply(writers));
    expect(writers.updateGeneratedField).toHaveBeenCalledWith('shortDescription', 'Portal | deploy | login fix | 1.2 | PRD');
    expect(writers.setChgPlanningContent).toHaveBeenCalledWith({ implementationPlan: '1. Deploy' });
  });

  it('reads all three plans from a reply that holds only the plans', () => {
    const plansOnlyReply = 'IMPLEMENTATION_PLAN: 1. Deploy\nTEST_PLAN: 1. Smoke test\nBACKOUT_PLAN: 1. Roll back';
    const draftReply = readAiDraftReply(plansOnlyReply, buildDraft());
    expect(draftReply.suggestions.map((suggestion) => suggestion.suggestedText)).toEqual(['1. Deploy', '1. Smoke test', '1. Roll back']);
  });

  it('skips anything that already says the same thing', () => {
    const draft = buildDraft({ generatedDescription: 'Fixes login.' } as Partial<CrgDraftState>);
    expect(readAiDraftReply(FULL_REPLY, draft).suggestions.map((suggestion) => suggestion.fieldLabel)).not.toContain('Description');
  });

  it('says plainly when the paste is not the reply', () => {
    const draftReply = readAiDraftReply('Sure! Here is a poem.', buildDraft());
    expect(draftReply.isUsable).toBe(false);
    expect(draftReply.message).toContain('does not look like');
  });
});

describe('readAiDraftReply with Google AI Mode (GH #499)', () => {
  const AI_MODE_REPLY = [
    'Here are the drafted ServiceNow Change Request fields.',
    '',
    'Short Description',
    'Portal | deploy | login fix | 1.2 | PRD',
    '',
    'Description',
    'Fixes login.',
    '',
    'Implementation Plan',
    '1. Deploy',
    '',
    'If you provide the test results, I can refine the test plan.',
  ].join('\n');

  it('reads the texts from headings, without the intro or the closing offer', () => {
    const draftReply = readAiDraftReply(AI_MODE_REPLY, buildDraft());

    expect(draftReply.suggestions.map((suggestion) => [suggestion.fieldLabel, suggestion.suggestedText])).toEqual([
      ['Short Description', 'Portal | deploy | login fix | 1.2 | PRD'], ['Description', 'Fixes login.'], ['Implementation Plan', '1. Deploy'],
    ]);
  });

  it('offers a follow-up for only the texts the reply left out — never a guess at them', () => {
    const draftReply = readAiDraftReply(AI_MODE_REPLY, buildDraft());

    expect(draftReply.followUpPrompt).toContain('JUSTIFICATION, RISK_AND_IMPACT, TEST_PLAN, BACKOUT_PLAN');
    expect(draftReply.followUpPrompt).not.toContain('SHORT_DESCRIPTION:');
    expect(draftReply.message).toMatch(/left out/);
  });

  it('asks for the whole form again when the reply could not be read', () => {
    expect(readAiDraftReply('Sure! Here is a poem.', buildDraft()).followUpPrompt).toMatch(/could not be read/);
  });

  it('needs no follow-up once every text is in', () => {
    const allTexts = 'SHORT_DESCRIPTION: a\nDESCRIPTION: b\nJUSTIFICATION: c\nRISK_AND_IMPACT: d\nIMPLEMENTATION_PLAN: e\nTEST_PLAN: f\nBACKOUT_PLAN: g';
    expect(readAiDraftReply(allTexts, buildDraft()).followUpPrompt).toBe('');
  });

  const relAndPrd = {
    relEnvironment: { isEnabled: true, plannedStartDate: '2026-10-20T22:00', plannedEndDate: '2026-10-20T23:00', configItem: { displayName: '' } },
    prdEnvironment: { isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00', configItem: { displayName: '' } },
  } as unknown as Partial<CrgDraftState>;
  const splitReply = 'Short Description\n[REL] Release\nTest Plan\nTest in REL\n\n2. PRD (Production) Change Request\nShort Description\n[PRD] Release';

  it('reads only the first of a draft per environment, and says why it offers the follow-up', () => {
    const draftReply = readAiDraftReply(splitReply, buildDraft(relAndPrd));
    expect(draftReply.suggestions.find((suggestion) => suggestion.fieldLabel === 'Test Plan')?.suggestedText).toBe('Test in REL');
    expect(draftReply.message).toMatch(/separate draft for each environment/);
    expect(draftReply.followUpPrompt).toMatch(/ONE set of texts/);
  });

  it('never asks about separate environments when the change has only one (owner, Dec 21)', () => {
    const draftReply = readAiDraftReply(splitReply, buildDraft());
    expect(draftReply.message).not.toMatch(/environment/);
    expect(draftReply.followUpPrompt).not.toMatch(/ONE set of texts|each environment/);
  });
});

describe('Copilot sub-headings inside a field (owner, Dec 21)', () => {
  // The shape that dropped Risk and Impact and the three plans: "Risk" and "Impact" written as sub-headings, as the
  // Formula Card's own sub-items read, inside RISK_AND_IMPACT.
  const SUB_HEADED_REPLY = [
    'SHORT_DESCRIPTION: Portal | deploy | login fix | v1.2 | PRD', 'DESCRIPTION: Fixes login.', 'JUSTIFICATION: Customers cannot log in.',
    'RISK_AND_IMPACT:', 'Risk', 'Low — one service.', 'Impact', 'Login only.',
    'IMPLEMENTATION_PLAN:', 'Implementation Steps', '1. Run the deploy workflow with tag v1.2.',
    'TEST_PLAN:', 'Testing', '1. Smoke test.',
    'BACKOUT_PLAN:', '1. Re-run the deploy workflow with tag v1.1.',
  ].join('\n');

  it('reads every field, and keeps the sub-headings as text of their field', () => {
    const draftReply = readAiDraftReply(SUB_HEADED_REPLY, buildDraft());
    const suggested = Object.fromEntries(draftReply.suggestions.map((suggestion) => [suggestion.fieldLabel, suggestion.suggestedText]));
    expect(draftReply.suggestions).toHaveLength(7);
    expect(suggested['Risk & Impact']).toBe('Risk\nLow — one service.\nImpact\nLogin only.');
    expect(suggested['Implementation Plan']).toContain('tag v1.2');
    expect(suggested['Test Plan']).toContain('Smoke test');
    expect(suggested['Backout Plan']).toContain('tag v1.1');
    expect(draftReply.followUpPrompt).toBe('');
  });
});

describe('the writing prompt asks no questions and uses the standard deployment method (owner, Dec 21)', () => {
  it('tells Copilot to ask nothing and write every field now', () => {
    const promptText = buildAiDraftPrompt(buildDraft());
    expect(promptText).toContain(BEST_GUESS_INSTRUCTION);
    expect(promptText).not.toMatch(/ask me for it/);
    expect(promptText).toMatch(/RISK_AND_IMPACT, IMPLEMENTATION_PLAN, TEST_PLAN and BACKOUT_PLAN/);
  });

  it('describes deploying and backing out with the GitHub Actions deployment workflows', () => {
    const promptText = buildAiDraftPrompt(buildDraft());
    STANDARD_DEPLOYMENT_LINES.forEach((deploymentLine) => expect(promptText).toContain(deploymentLine));
    expect(promptText).toMatch(/GitHub Actions deployment workflow/);
    expect(promptText).toMatch(/previous release tag/);
  });
});

describe('one round writes the change and times its tasks (owner, Dec 12)', () => {
  const BLANK = { sysId: '', displayName: '' };
  const untimedTask = (taskId: string, shortDescription: string) => ({
    id: taskId, name: '', createdAt: '', shortDescription, description: '', assignmentGroup: BLANK, assignedTo: BLANK,
    plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: '',
  });
  const TIMED = { implementationMinutes: '30', validationMinutes: '15', backoutMinutes: '20' };
  const prdOn = { isEnabled: true, plannedStartDate: '2026-10-24T22:00', plannedEndDate: '2026-10-25T01:00', configItem: { displayName: '' } };
  const draftWithTasks = (changeTasks: unknown[]) => buildDraft({ prdEnvironment: prdOn, changeTasks } as unknown as Partial<CrgDraftState>);
  const WRITING_REPLY = [
    'SHORT_DESCRIPTION: Portal | deploy | login fix', 'DESCRIPTION: Fixes login.', 'JUSTIFICATION: Customers cannot log in.',
    'RISK_AND_IMPACT: Low.', 'IMPLEMENTATION_PLAN: 1. Deploy', 'TEST_PLAN: 1. Smoke test', 'BACKOUT_PLAN: 1. Redeploy previous',
  ].join('\n');
  const TIMING_TABLE = 'TIMELINE:\nTask | Implementation minutes | Validation minutes | Backout minutes | Runs | Why\nT1 — Deploy | 30 | 15 | 20 | in order | deploy';

  it('asks for the timings in the same prompt, and has the plans built from them', () => {
    const promptText = buildAiDraftPrompt(draftWithTasks([untimedTask('c1', 'Deploy')]));
    expect(promptText).toContain('BACKOUT_PLAN:');
    expect(promptText).toContain('TIMELINE:');
    expect(promptText).toContain('T1 — Deploy | ___ | ___ | ___ | ___ | ___');
    expect(promptText).toContain('worked out from the task timings you give in the TIMELINE table below');
  });

  it('asks for no timings once every task has them', () => {
    const promptText = buildAiDraftPrompt(draftWithTasks([{ ...untimedTask('c1', 'Deploy'), durationEstimates: TIMED }]));
    expect(promptText).not.toContain('TIMELINE:');
    expect(promptText).toContain('must follow the task timeline above');
  });

  it('reads the writing and the timings from one reply, keeping the table out of the Backout Plan', () => {
    const roundRead = readAiDraftRound(`${WRITING_REPLY}\n\n${TIMING_TABLE}`, draftWithTasks([untimedTask('c1', 'Deploy')]), EMPTY_AI_DRAFT_ROUND_MEMORY);
    expect(roundRead.writing?.suggestions.find((suggestion) => suggestion.suggestionId === 'backoutPlan')?.suggestedText).toBe('1. Redeploy previous');
    expect(roundRead.timing?.estimatesByTaskId.c1).toEqual(TIMED);
    expect(roundRead.followUpPrompt).toBe('');
    expect(roundRead.message).toContain('Every task is timed (1)');
    expect(roundRead.memory.isWritingComplete).toBe(true);
  });

  it('asks only for the timings when the reply wrote the texts but skipped the table', () => {
    const roundRead = readAiDraftRound(WRITING_REPLY, draftWithTasks([untimedTask('c1', 'Deploy')]), EMPTY_AI_DRAFT_ROUND_MEMORY);
    expect(roundRead.followUpPrompt).toContain('T1 — Deploy | ___');
    expect(roundRead.followUpPrompt).not.toContain('SHORT_DESCRIPTION');
    expect(roundRead.message).toContain('did not time the tasks');
  });

  it('then reads the timings alone without asking for the writing again', () => {
    const draft = draftWithTasks([untimedTask('c1', 'Deploy')]);
    const firstRead = readAiDraftRound(WRITING_REPLY, draft, EMPTY_AI_DRAFT_ROUND_MEMORY);
    const secondRead = readAiDraftRound(TIMING_TABLE, draft, firstRead.memory);
    expect(secondRead.writing).toBeNull();
    expect(secondRead.timing?.estimatesByTaskId.c1).toEqual(TIMED);
    expect(secondRead.followUpPrompt).toBe('');
  });

  it('asks for both, in one follow-up, when texts and timings are missing', () => {
    const roundRead = readAiDraftRound('SHORT_DESCRIPTION: Portal | deploy', draftWithTasks([untimedTask('c1', 'Deploy')]), EMPTY_AI_DRAFT_ROUND_MEMORY);
    expect(roundRead.followUpPrompt).toContain('Two things are still missing');
    expect(roundRead.followUpPrompt).toContain('BACKOUT_PLAN: [text]');
    expect(roundRead.followUpPrompt).toContain('T1 — Deploy | ___');
    expect(roundRead.followUpPrompt).not.toContain('SHORT_DESCRIPTION: [text]');
  });

  it('says the timings are in but the writing is not, when only the table was pasted first', () => {
    const roundRead = readAiDraftRound(TIMING_TABLE, draftWithTasks([untimedTask('c1', 'Deploy')]), EMPTY_AI_DRAFT_ROUND_MEMORY);
    expect(roundRead.message).toContain('The task timings are in, but the writing is not');
    expect(roundRead.timing?.isUsable).toBe(true);
    expect(roundRead.followUpPrompt).toContain('SHORT_DESCRIPTION');
  });

  it('asks for no timings for a change with no tasks', () => {
    const roundRead = readAiDraftRound(WRITING_REPLY, buildDraft(), EMPTY_AI_DRAFT_ROUND_MEMORY);
    expect(roundRead.timing).toBeNull();
    expect(roundRead.followUpPrompt).toBe('');
  });

  it('joins two follow-ups only when both are needed', () => {
    expect(combineRoundFollowUps('A', '')).toBe('A');
    expect(combineRoundFollowUps('', 'B')).toBe('B');
    expect(combineRoundFollowUps('A', 'B')).toMatch(/^Two things are still missing[\s\S]*A[\s\S]*B$/);
  });
});

describe('the writing prompt fits one Copilot message and never contradicts itself (GH #544)', () => {
  // The size of the change in GH #544: four tasks with people, two carrying the same pasted release details.
  const RELEASE_DETAILS = `Release details from Confluence\n${'PR, branch prd, database name facets_X, execution type update. '.repeat(6)}`;
  const buildTask = (taskId: string, shortDescription: string, description: string, isTimed: boolean) => ({
    id: taskId, name: '', createdAt: '', shortDescription, description, assignmentGroup: { sysId: '', displayName: 'Enrollment Integration Delivery' },
    assignedTo: { sysId: '', displayName: 'Pat Example' }, plannedStartDate: '', plannedEndDate: '', closeNotes: '', changeTaskType: '',
    ...(isTimed ? { durationEstimates: { implementationMinutes: '45', validationMinutes: '20', backoutMinutes: '30' } } : {}),
  });
  const buildUsualDraft = (isTimed: boolean) => buildDraft({
    prdEnvironment: { isEnabled: true, plannedStartDate: '2026-12-29T16:00', plannedEndDate: '2026-12-29T20:00', configItem: { displayName: '' } },
    changeTasks: [
      buildTask('c1', 'Deploy to PRD', RELEASE_DETAILS, isTimed), buildTask('c2', 'Prod Support stand-by', RELEASE_DETAILS, isTimed),
      buildTask('c3', 'Technical checkout', '', isTimed), buildTask('c4', 'Business checkout', '', isTimed),
    ],
  } as unknown as Partial<CrgDraftState>);

  it.each([true, false])('goes to Copilot as one message for a usual change (tasks timed: %s)', (isTimed) => {
    expect(measureAssistantMessage(buildAiDraftPrompt(buildUsualDraft(isTimed)))).toBeLessThan(ASSISTANT_MESSAGE_CHARACTER_LIMIT);
  });

  it('states release details shared by several tasks once, naming every task they belong to', () => {
    const promptText = buildAiDraftPrompt(buildUsualDraft(true));
    expect(promptText.split('Release details from Confluence').length - 1).toBe(1);
    expect(promptText).toContain('Deploy to PRD and Prod Support stand-by: Release details from Confluence');
  });

  it('never asks for a placeholder, and never forbids the checks its own method asks for', () => {
    const promptText = buildAiDraftPrompt(buildUsualDraft(true));
    expect(promptText).not.toContain('[CONFIRM: <');
    expect(promptText).not.toMatch(/never add health checks/i);
    expect(promptText).toMatch(/Never invent a name, date, time, count, record number, link or test result/);
  });

  it('asks for every Formula Card item, and gives the reply form last', () => {
    const promptText = buildAiDraftPrompt(buildUsualDraft(true));
    ['Blast Radius', 'Go or No-Go Criteria', 'Success Criteria', 'Backout Trigger', 'Recovery Point'].forEach((cardItem) => expect(promptText).toContain(`- ${cardItem}`));
    expect(promptText.indexOf('BACKOUT_PLAN: [')).toBeGreaterThan(promptText.indexOf('Writing rules:'));
  });
});

describe('field labels Copilot dressed up are still read (GH #544)', () => {
  const FIELD_TEXTS: ReadonlyArray<readonly [string, string]> = [
    ['SHORT_DESCRIPTION', 'Portal | deploy'], ['DESCRIPTION', 'Fixes login.'], ['JUSTIFICATION', 'Customers cannot log in.'], ['RISK_AND_IMPACT', 'Low.'],
    ['IMPLEMENTATION_PLAN', '1. Deploy'], ['TEST_PLAN', '1. Smoke test'], ['BACKOUT_PLAN', '1. Redeploy previous'],
  ];
  const LABEL_STYLES: ReadonlyArray<readonly [string, (marker: string, labelIndex: number) => string]> = [
    ['bold', (marker) => `**${marker}:** `],
    ['bold, colon outside', (marker) => `**${marker}**: `],
    ['a heading alone on its line', (marker) => `## ${marker}\n`],
    ['bold alone on its line', (marker) => `**${marker}**\n`],
    ['a bold bullet', (marker) => `- **${marker}:** `],
    ['a numbered line', (marker, labelIndex) => `${labelIndex + 1}. ${marker}: `],
    ['spaces for underscores', (marker) => `${marker.replace(/_/g, ' ')}: `],
    ['a numbered heading with spaces', (marker, labelIndex) => `${labelIndex + 1}. ${marker.replace(/_/g, ' ')}\n`],
    ['escaped underscores', (marker) => `${marker.replace(/_/g, '\\_')}: `],
    ['an ampersand', (marker) => `${marker.replace('_AND_', ' & ')}: `],
  ];

  it.each(LABEL_STYLES)('reads all seven fields when each label is %s', (_styleName, writeLabel) => {
    const replyText = FIELD_TEXTS.map(([marker, fieldText], labelIndex) => `${writeLabel(marker, labelIndex)}${fieldText}`).join('\n\n');
    const draftReply = readAiDraftReply(replyText, buildDraft());
    expect(draftReply.suggestions.map((suggestion) => suggestion.suggestedText)).toEqual(FIELD_TEXTS.map(([, fieldText]) => fieldText));
    expect(draftReply.followUpPrompt).toBe('');
  });

  it('leaves a plan\'s own words alone', () => {
    const replyText = 'IMPLEMENTATION_PLAN:\n1. Follow the Test Plan: run it\n2. Description of the run is saved\nBACKOUT_PLAN: 1. Redeploy';
    expect(readAiDraftReply(replyText, buildDraft()).suggestions[0].suggestedText).toBe('1. Follow the Test Plan: run it\n2. Description of the run is saved');
  });
});
