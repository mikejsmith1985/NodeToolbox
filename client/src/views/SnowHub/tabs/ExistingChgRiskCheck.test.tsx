// ExistingChgRiskCheck.test.tsx — Risk-checking an existing CHG and its CTASKs in one pass, and fixing both (GH #395).

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchChangeJiraStories } from '../chgFormula/changeJiraStories.ts';
import { fetchChangeOutages } from '../outage/changeOutageRecord.ts';
import { fetchChangeAttachmentFileNames, fetchReviewedCtasks, saveCtaskFix } from '../chgFormula/ctaskReviewApi.ts';
import type { ReviewedCtask } from '../chgFormula/ctaskReviewRecord.ts';
import { useAiAssist } from '../hooks/useAiAssist.ts';
import { ExistingChgRiskCheck } from './ExistingChgRiskCheck.tsx';

vi.mock('../chgFormula/ctaskReviewApi.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chgFormula/ctaskReviewApi.ts')>()),
  fetchReviewedCtasks: vi.fn(),
  fetchChangeAttachmentFileNames: vi.fn(),
  saveCtaskFix: vi.fn(),
}));
vi.mock('../chgFormula/changeJiraStories.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chgFormula/changeJiraStories.ts')>()),
  fetchChangeJiraStories: vi.fn(),
}));
vi.mock('../outage/changeOutageRecord.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../outage/changeOutageRecord.ts')>()),
  fetchChangeOutages: vi.fn(async () => []),
}));
vi.mock('../hooks/useAiAssist.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useAiAssist.ts')>()),
  useAiAssist: vi.fn(),
}));

const CHANGE_CI = { sysId: 'ci-recon', displayName: 'Recon Service' };
const FIELD_VALUES = {
  shortDescription: 'Recon | deploy v1.5 | REL',
  description: 'Deploys v1.5.',
  justification: 'Fixes LIS mismatch.',
  riskImpact: 'Low.',
  implementationPlan: 'Run pipeline.',
  testPlan: 'Smoke test.',
  backoutPlan: 'Redeploy v1.4.',
};

const MISALIGNED_TASK: ReviewedCtask = {
  sysId: 'task-1',
  number: 'CTASK0012345',
  shortDescription: 'Deploy recon service',
  description: 'Run the pipeline.',
  typeLabel: 'Implementation',
  isImplementation: true,
  configItem: { sysId: 'ci-other', displayName: 'Billing' },
  assignedTo: { sysId: 'usr-1', displayName: 'Jane Smith' },
  assignmentGroup: { sysId: 'grp-1', displayName: 'Platform Team' },
  backoutPlan: 'Revert.',
  backoutFieldName: 'u_backout_plan',
};

function renderPanel(onApplyChangeFields = vi.fn(() => 1), fieldValues = FIELD_VALUES, isProduction = false) {
  render(
    <ExistingChgRiskCheck
      changeConfigItem={CHANGE_CI}
      changeSysId="chg-1"
      fieldValues={fieldValues}
      isProduction={isProduction}
      onApplyChangeFields={onApplyChangeFields}
      promptContext={{
        categoryLabel: 'Software', changeTypeLabel: 'Normal', isExpedited: false, configItemLabel: 'Recon Service',
        assignmentGroupLabel: 'Cleanup Crew', changeOwnerLabel: 'Smith, Mike', environmentLines: [], assessmentLines: [],
        changeTaskLines: [],
      }}
    />,
  );
  return onApplyChangeFields;
}

/** Opens the Risk Check round and waits for it: the tasks are read again from ServiceNow before its prompt is built. */
async function openRiskCheck() {
  fireEvent.click(screen.getByRole('button', { name: /Risk check CHG \+ CTASKs/ }));
  await waitFor(() => expect(screen.queryByText(/^Inline round:/) ?? screen.queryByLabelText(/Paste Copilot/)).not.toBeNull());
}

/** Opens the AI round behind a button, pastes a reply into the modal and uses it. */
async function pasteReply(buttonName: RegExp, replyText: string, useButtonName: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: buttonName }));
  fireEvent.change(await screen.findByLabelText(/Paste Copilot/), { target: { value: replyText } });
  fireEvent.click(screen.getByRole('button', { name: useButtonName }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
}

describe('ExistingChgRiskCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([MISALIGNED_TASK]);
    vi.mocked(saveCtaskFix).mockResolvedValue(undefined);
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  it('reads the change\'s tasks and flags a task on another CI, with no AI needed', async () => {
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: false } as ReturnType<typeof useAiAssist>);
    renderPanel();

    expect(await screen.findByText(/CTASK0012345 · Configuration item/)).toBeInTheDocument();
    expect(fetchReviewedCtasks).toHaveBeenCalledWith('chg-1');
    expect(screen.queryByRole('button', { name: /Risk check CHG \+ CTASKs/ })).not.toBeInTheDocument();
  });

  it('reads the Jira stories the change names and gives them to the risk check (GH #415)', async () => {
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([
      { key: 'ENCUC-77', fields: { summary: 'Fix recon totals', description: 'Affects 300 enrolled members.' } },
    ] as Awaited<ReturnType<typeof fetchChangeJiraStories>>);
    renderPanel(undefined, { ...FIELD_VALUES, description: 'Deploys v1.5 for ENCUC-77.' });

    expect(await screen.findByText(/Read 1 Jira story named in the change: ENCUC-77/)).toBeInTheDocument();
    expect(fetchChangeJiraStories).toHaveBeenCalledWith(['ENCUC-77']);

    await openRiskCheck();
    expect(screen.getByDisplayValue(/Jira work this change delivers[\s\S]*Description: Affects 300 enrolled members\./))
      .toBeInTheDocument();
  });

  it('gives the risk check the files on the change and each task\'s estimated minutes (GH #415)', async () => {
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue(['CHG0012345-test-evidence.zip']);
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([{
      ...MISALIGNED_TASK,
      description: 'Run the pipeline.\nImplementation: 30 minutes\nPost-deployment validation/monitoring: 20 minutes',
    }]);
    renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await waitFor(() => expect(fetchChangeAttachmentFileNames).toHaveBeenCalledWith('chg-1'));

    await openRiskCheck();

    expect(screen.getByDisplayValue(/Files attached to the change:\s+CHG0012345-test-evidence\.zip/)).toBeInTheDocument();
    expect(screen.getByDisplayValue(/CTASK0012345 — [^\n]*implementation 30 min, validation 20 min, backout \? min/))
      .toBeInTheDocument();
  });

  it('settles the team\'s standing answers and the CTASK durations itself, whatever the review asks (GH #415)', async () => {
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([{
      ...MISALIGNED_TASK,
      configItem: CHANGE_CI,
      description: 'Run the pipeline.\nImplementation: 30 minutes',
    }]);
    renderPanel();
    await screen.findByText(/CTASK checks pass/);

    await openRiskCheck();
    expect(screen.getByDisplayValue(/Team standards[\s\S]*Estimated durations \(the CTASK estimates added up\): implementation 30 min/))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await pasteReply(/Risk check CHG \+ CTASKs/, [
      'INFO | Bridge or Command Center — What bridge will be used?',
      'INFO | Implementation Duration — How long will it take?',
      'INFO | Business Validation — Who validates?',
      'VERDICT: NOT READY — no text gaps.',
    ].join('\n'), /Use this review/);

    const questionList = await screen.findByRole('list', { name: 'Questions for you' });
    expect(within(questionList).getByText('Business Validation')).toBeInTheDocument();
    expect(within(questionList).queryByText('Bridge or Command Center')).not.toBeInTheDocument();
    expect(within(questionList).queryByText('Implementation Duration')).not.toBeInTheDocument();
  });

  it('sets a misaligned task\'s CI to the change\'s in ServiceNow, then reads the tasks again', async () => {
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: /Set CI to Recon Service on 1 task/ }));

    await waitFor(() => expect(saveCtaskFix).toHaveBeenCalledWith(MISALIGNED_TASK, { configItemSysId: 'ci-recon' }));
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalledTimes(2));
  });

  it('reads the tasks again when the check opens, so a task added since the first read is in the prompt (GH #499)', async () => {
    vi.mocked(fetchReviewedCtasks).mockResolvedValueOnce([]).mockResolvedValueOnce([MISALIGNED_TASK]);
    renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalledTimes(1));

    await openRiskCheck();

    expect(fetchReviewedCtasks).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue(/Change tasks:\s+CTASK0012345 — /)).toBeInTheDocument();
  });

  it('checks the change and its tasks in one prompt and shows one review with the CI rule folded in', async () => {
    renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);

    await openRiskCheck();
    expect(screen.getByDisplayValue(/CTASK0012345 — Deploy recon service/)).toBeInTheDocument();
    // The task's own instructions are the deployment facts a plan is built from — given in full (GH #415).
    expect(screen.getByDisplayValue(/Change task instructions[^\n]*:\s+CTASK0012345: Run the pipeline\./)).toBeInTheDocument();
    // The task's assignee is who deploys it — given as a record fact, never asked for (GH #415).
    expect(screen.getByDisplayValue(/CTASK0012345 — Deploy recon service \(Implementation\) — assigned to Jane Smith \(group: Platform Team\)/))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await pasteReply(/Risk check CHG \+ CTASKs/, 'PASS | Backout Plan — clear.\nGAP | CTASK0012345 · Backout plan — only says Revert. — Fix: name the steps.\nVERDICT: NOT READY — 1 gap(s).', /Use this review/);

    expect(await screen.findByText(/NOT READY — 2 gap/)).toBeInTheDocument();
  });

  it('draws a round wherever the host asks instead of the pop-up, when given a renderer (SNow Wizard)', async () => {
    render(
      <ExistingChgRiskCheck changeConfigItem={CHANGE_CI} changeSysId="chg-1" fieldValues={FIELD_VALUES} onApplyChangeFields={vi.fn(() => 1)}
        promptContext={{
          categoryLabel: 'Software', changeTypeLabel: 'Normal', isExpedited: false, configItemLabel: 'Recon Service',
          assignmentGroupLabel: 'Cleanup Crew', changeOwnerLabel: 'Smith, Mike', environmentLines: [], assessmentLines: [], changeTaskLines: [],
        }}
        renderPromptSession={(session) => <p>{`Inline round: ${session.applyButtonLabel}`}</p>} />,
    );
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await openRiskCheck();
    expect(screen.getByText(/^Inline round:/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('applies a fix round to the change fields and stages the task\'s new backout plan to write', async () => {
    const onApplyChangeFields = renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await pasteReply(/Risk check CHG \+ CTASKs/, 'GAP | Backout Plan — no timing. — Fix: add timing.\nGAP | CTASK0012345 · Backout plan — only says Revert.\nVERDICT: NOT READY — 2 gap(s).', /Use this review/);

    await pasteReply(/Fix these gaps/, 'BACKOUT_PLAN:\nRedeploy v1.4 within 15 minutes.\nCTASK0012345_BACKOUT_PLAN:\n1. Stop the job.\n2. Redeploy v1.4.', /Apply/);

    expect(onApplyChangeFields).toHaveBeenCalledWith({ backoutPlan: 'Redeploy v1.4 within 15 minutes.' });
    fireEvent.click(await screen.findByRole('button', { name: /Write 1 CTASK fix to ServiceNow/ }));
    await waitFor(() => expect(saveCtaskFix).toHaveBeenCalledWith(MISALIGNED_TASK, { backoutPlan: '1. Stop the job.\n2. Redeploy v1.4.' }));
  });
});

describe('ExistingChgRiskCheck — questions for the owner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  it('re-checks a question on Check again, beside the fix round that would ask it', async () => {
    renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalled());
    await pasteReply(/Risk check CHG \+ CTASKs/, 'PASS | Short Description — Clear.\nINFO | Support Coverage — Who is on call?\nVERDICT: NOT READY — 0 gap(s).', /Use this review/);

    expect(screen.getByRole('button', { name: /Fix with Copilot — it will ask you 1 question/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));

    expect(await screen.findByDisplayValue(/re-checking specific gaps[\s\S]*Support Coverage/)).toBeInTheDocument();
  });

  it('sends the questions to the fix round for the assistant to ask in its chat', async () => {
    renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalled());
    await pasteReply(/Risk check CHG \+ CTASKs/, 'INFO | Support Coverage — Who is on call?\nVERDICT: NOT READY — no text gaps; 1 fact needed from you.', /Use this review/);

    fireEvent.click(screen.getByRole('button', { name: /Fix with Copilot — it will ask you 1 question/ }));

    expect(screen.getByDisplayValue(/Questions to settle with me first:\s+- Support Coverage — Who is on call\?/)).toBeInTheDocument();
  });
});

describe('ExistingChgRiskCheck — staged CTASK fixes reach ServiceNow (GH #415)', () => {
  const NO_PLAN_TASK: ReviewedCtask = { ...MISALIGNED_TASK, configItem: CHANGE_CI, backoutPlan: '' };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  /** Reviews the change, then applies a fix round that stages a backout plan for the task. */
  async function stageBackoutPlan() {
    renderPanel();
    await screen.findByText(/CTASK0012345 · Backout plan/);
    await pasteReply(/Risk check CHG \+ CTASKs/, 'PASS | Backout Plan — clear.\nVERDICT: NOT READY — 1 gap(s).', /Use this review/);
    await pasteReply(/Fix these gaps/, 'CTASK0012345_BACKOUT_PLAN:\n1. Stop the job.\n2. Redeploy v1.4.', /Apply/);
    await screen.findByRole('button', { name: /Write 1 CTASK fix to ServiceNow/ });
  }

  it('writes a staged backout plan before Check again, so the re-check reads what was fixed', async () => {
    let isPlanWritten = false;
    vi.mocked(saveCtaskFix).mockImplementation(async () => {
      isPlanWritten = true;
    });
    vi.mocked(fetchReviewedCtasks).mockImplementation(async () => [isPlanWritten ? { ...NO_PLAN_TASK, backoutPlan: '1. Stop the job.' } : NO_PLAN_TASK]);
    await stageBackoutPlan();

    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));

    await waitFor(() => expect(saveCtaskFix).toHaveBeenCalledWith(NO_PLAN_TASK, { backoutPlan: '1. Stop the job.\n2. Redeploy v1.4.' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Write 1 CTASK fix/ })).not.toBeInTheDocument());
    expect(screen.queryByText(/is an implementation task with no backout plan/)).not.toBeInTheDocument();
  });

  it('says so when ServiceNow accepts a backout plan but does not keep it, instead of looping', async () => {
    vi.mocked(saveCtaskFix).mockResolvedValue(undefined);
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([NO_PLAN_TASK]);
    await stageBackoutPlan();

    fireEvent.click(screen.getByRole('button', { name: /Write 1 CTASK fix to ServiceNow/ }));

    expect(await screen.findByText(/ServiceNow did not keep the backout plan on CTASK0012345/)).toBeInTheDocument();
  });
});

describe('ExistingChgRiskCheck — a pasted question is not a reply (GH #415)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([]);
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  it('says to answer the assistant in its chat when its question is pasted in place of the fields', async () => {
    renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalled());
    await pasteReply(/Risk check CHG \+ CTASKs/, 'GAP | Backout Plan — no timing. — Fix: add timing.\nVERDICT: NOT READY — 1 gap(s).', /Use this review/);

    fireEvent.click(screen.getByRole('button', { name: /Fix these gaps/ }));
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), {
      target: { value: 'Conflicts — Were change calendar and CI conflict checks completed with no unresolved collisions?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply/ }));

    expect(await screen.findByText(/That is the assistant's question — answer it in the Copilot chat/)).toBeInTheDocument();
  });
});

describe('ExistingChgRiskCheck — the outage record (a Production change was rejected without one)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([]);
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  it('lists a missing outage record among the form fields to set, whatever the review says', async () => {
    vi.mocked(fetchChangeOutages).mockResolvedValue([]);
    renderPanel(undefined, FIELD_VALUES, true);
    await waitFor(() => expect(fetchChangeOutages).toHaveBeenCalledWith('chg-1'));

    await pasteReply(/Risk check CHG \+ CTASKs/, 'PASS | Backout Plan — clear.\nVERDICT: READY FOR APPROVAL', /Use this review/);

    const formFieldList = await screen.findByRole('list', { name: 'Fix in the change form' });
    expect(within(formFieldList).getByText('Outage Record')).toBeInTheDocument();
    expect(screen.queryByText('VERDICT: READY FOR APPROVAL')).not.toBeInTheDocument();
  });

  it('never asks Copilot about the outage record on Check again, since only ServiceNow can answer it (GH #544)', async () => {
    vi.mocked(fetchChangeOutages).mockResolvedValue([]);
    renderPanel(undefined, FIELD_VALUES, true);
    await waitFor(() => expect(fetchChangeOutages).toHaveBeenCalledWith('chg-1'));
    await pasteReply(/Risk check CHG \+ CTASKs/, 'Item | Answer | Finding | Fix\nBlast Radius | GAP | No consumers named. | Name them.', /Use this review/);

    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));

    expect(await screen.findByDisplayValue(/Blast Radius \| ___/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Outage Record \| ___/)).not.toBeInTheDocument();
  });
});

describe('ExistingChgRiskCheck — Google AI Mode replies (GH #499)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([MISALIGNED_TASK]);
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(fetchChangeOutages).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  it('asks for the review as a table ending the prompt, with a row for each implementation task', async () => {
    renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await openRiskCheck();

    // The table ends the prompt — its last part when it comes in parts (GH #499).
    const promptFields = screen.getAllByLabelText(/^Prompt( part \d+ of \d+)?$/);
    const promptText = (promptFields[promptFields.length - 1] as HTMLTextAreaElement).value;
    expect(promptText.trim().endsWith('CTASK0012345 · Backout plan | ___ | ___ | ___')).toBe(true);
  });

  it('reads a markdown-table review, and offers a follow-up for the rows it left blank', async () => {
    renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await openRiskCheck();
    const tableReply = [
      'Here is the review.',
      '| Item | Answer | Finding | Fix |',
      '|---|---|---|---|',
      '| Blast Radius | GAP | No consumers named. | List them in RISK_AND_IMPACT. |',
      '| CTASK0012345 · Backout plan | PASS | Steps and owner are named. | ___ |',
      'If you would like, I can draft the missing text.',
    ].join('\n');
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: tableReply } });
    fireEvent.click(screen.getByRole('button', { name: /Use this review/ }));

    const followUpText = (screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value;
    expect(followUpText).toContain('Short Description | ___ | ___ | ___');
    expect(followUpText).not.toContain('Blast Radius | ___');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Blast Radius')).toBeInTheDocument();
  });

  it('offers the table again, instead of a dead end, when the review could not be read', async () => {
    renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await openRiskCheck();
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'Overall the change looks reasonable.' } });
    fireEvent.click(screen.getByRole('button', { name: /Use this review/ }));

    expect(screen.getByText(/No answers could be read/)).toBeInTheDocument();
    expect((screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value).toMatch(/could not be read/);
  });

  it('applies a fix written under headings, and offers the labelled form when nothing could be read', async () => {
    const onApplyChangeFields = renderPanel();
    await screen.findByText(/CTASK0012345 · Configuration item/);
    await pasteReply(/Risk check CHG \+ CTASKs/, 'Item | Answer | Finding | Fix\nBackout Plan | GAP | No timing. | Add timing.', /Use this review/);

    fireEvent.click(screen.getByRole('button', { name: /Fix these gaps/ }));
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'I think the plan is mostly fine as written.' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply/ }));
    expect((screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value).toContain('BACKOUT_PLAN: [text]');

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'Here is the fix.\n\nBackout Plan\nRedeploy v1.4 within 15 minutes.\n\nWould you like me to adjust anything?' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply/ }));
    expect(onApplyChangeFields).toHaveBeenCalledWith({ backoutPlan: 'Redeploy v1.4 within 15 minutes.' });
  });
});

describe('ExistingChgRiskCheck — any answer is read in any round (GH #544)', () => {
  const GAP_REVIEW = 'Item | Answer | Finding | Fix\nAffected Users or Customers | GAP | Does not say if users are interrupted. | Say so in the Description.';
  const CHECK_ANSWER = '```text\nRISK_CHECK_TABLE:\nItem | Answer | Finding | Fix\nAffected Users or Customers | PASS | Says no interruption is planned. | ___\n```';
  const FIX_ANSWER = 'Here it is.\n```text\nDESCRIPTION: Deploys v1.5. No interruption is planned.\n```\nGenerated by an assistant';
  const FIXED_FIELDS = { description: 'Deploys v1.5. No interruption is planned.' };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReviewedCtasks).mockResolvedValue([]);
    vi.mocked(fetchChangeJiraStories).mockResolvedValue([]);
    vi.mocked(fetchChangeAttachmentFileNames).mockResolvedValue([]);
    vi.mocked(useAiAssist).mockReturnValue({ isUnlocked: true } as ReturnType<typeof useAiAssist>);
  });

  async function openReviewWithGap() {
    const onApplyChangeFields = renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalled());
    await pasteReply(/Risk check CHG \+ CTASKs/, GAP_REVIEW, /Use this review/);
    return onApplyChangeFields;
  }

  it('after a fix, offers only Check again and leaves the chat around the code block out of the field', async () => {
    const onApplyChangeFields = await openReviewWithGap();
    await pasteReply(/Fix these gaps/, FIX_ANSWER, /Apply/);

    expect(onApplyChangeFields).toHaveBeenCalledWith(FIXED_FIELDS);
    expect(screen.queryByRole('button', { name: /Fix these gaps/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check again/ })).toBeInTheDocument();
  });

  it('uses a check answer pasted into the fix round, instead of refusing it', async () => {
    const onApplyChangeFields = await openReviewWithGap();
    await pasteReply(/Fix these gaps/, CHECK_ANSWER, /Apply/);

    expect(onApplyChangeFields).not.toHaveBeenCalled();
    expect(screen.getByText('READY FOR APPROVAL')).toBeInTheDocument();
  });

  it('puts in fixes pasted into the Check again round, then still asks for the re-check', async () => {
    const onApplyChangeFields = await openReviewWithGap();
    await pasteReply(/Check again/, FIX_ANSWER, /Use this re-check/);

    expect(onApplyChangeFields).toHaveBeenCalledWith(FIXED_FIELDS);
    expect(screen.queryByText('READY FOR APPROVAL')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check again/ })).toBeInTheDocument();
  });

  it('says why rewritten text pasted into a full check was not used', async () => {
    const onApplyChangeFields = renderPanel();
    await openRiskCheck();
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: FIX_ANSWER } });
    fireEvent.click(screen.getByRole('button', { name: /Use this review/ }));

    expect(screen.getByText(/rewrites the change instead of checking it/)).toBeInTheDocument();
    expect(onApplyChangeFields).not.toHaveBeenCalled();
  });

  it('lists a gap in a planned date as a form field, never as a gap Copilot is asked to rewrite', async () => {
    renderPanel();
    await waitFor(() => expect(fetchReviewedCtasks).toHaveBeenCalled());
    await pasteReply(/Risk check CHG \+ CTASKs/, 'Item | Answer | Finding | Fix\nPlanned Start | GAP | Too early. | Move it.', /Use this review/);

    expect(within(await screen.findByRole('list', { name: 'Fix in the change form' })).getByText('Planned Start')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fix these gaps/ })).not.toBeInTheDocument();
  });
});
