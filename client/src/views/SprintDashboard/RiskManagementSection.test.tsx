// RiskManagementSection.test.tsx — Tests for the Risk Management section utility functions, plus a
// render guard proving this panel no longer owns an AI Assist unlock prompt (feature 016 Part 1).

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockJiraGet, mockJiraPut } = vi.hoisted(() => ({
  mockJiraGet: vi.fn(),
  mockJiraPut: vi.fn(),
}));

vi.mock('../../services/jiraApi.ts', () => ({
  jiraGet: mockJiraGet,
  jiraPut: mockJiraPut,
}));

import RiskManagementSection from './RiskManagementSection.tsx';
import { setAiAssistUnlocked } from '../../store/aiAssistStore.ts';
import { ASSISTANT_MESSAGE_CHARACTER_LIMIT } from '../../utils/aiPromptParts.ts';

// ── Inline test utilities (mirror the module-private helpers) ──

interface AiAssistRiskItem {
  key: string;
  description: string;
  riskResponse?: string;
  priority?: string;
}

function parseAiAssistRiskResponse(
  responseText: string,
  validRiskKeys: ReadonlySet<string>,
): { items: AiAssistRiskItem[]; errorMessage: string | null } {
  const jsonMatch = responseText.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    return { items: [], errorMessage: 'No JSON array found in the response. Paste the full AI Assist output.' };
  }

  let parsedItems: unknown;
  try {
    parsedItems = JSON.parse(jsonMatch[0]);
  } catch {
    return { items: [], errorMessage: 'Response contains invalid JSON. Check the pasted text.' };
  }

  if (!Array.isArray(parsedItems)) {
    return { items: [], errorMessage: 'Expected a JSON array at the top level.' };
  }

  const validItems: AiAssistRiskItem[] = [];
  for (const parsedItem of parsedItems) {
    if (typeof parsedItem !== 'object' || parsedItem === null) continue;
    const candidate = parsedItem as Record<string, unknown>;
    const issueKey = typeof candidate.key === 'string' ? candidate.key.trim().toUpperCase() : '';
    const description = typeof candidate.description === 'string' ? candidate.description.trim() : '';
    if (!issueKey || !validRiskKeys.has(issueKey) || !description) continue;

    validItems.push({
      key: issueKey,
      description,
      riskResponse: typeof candidate.riskResponse === 'string' ? candidate.riskResponse.trim() : undefined,
      priority: typeof candidate.priority === 'string' ? candidate.priority.trim() : undefined,
    });
  }

  if (validItems.length === 0) {
    return { items: [], errorMessage: 'No valid risk updates found. Check that the issue keys match this PI.' };
  }

  return { items: validItems, errorMessage: null };
}

// ── Tests ──

describe('parseAiAssistRiskResponse', () => {
  it('extracts a valid risk update from a clean JSON array', () => {
    const json = JSON.stringify([
      { key: 'PROJ-1', description: 'There is a risk that: ...', riskResponse: 'Mitigate', priority: 'High' },
    ]);
    const { items, errorMessage } = parseAiAssistRiskResponse(json, new Set(['PROJ-1']));

    expect(errorMessage).toBeNull();
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe('PROJ-1');
    expect(items[0].riskResponse).toBe('Mitigate');
    expect(items[0].priority).toBe('High');
  });

  it('normalises issue keys to upper case', () => {
    const json = JSON.stringify([
      { key: 'proj-2', description: 'There is a risk that: ...' },
    ]);
    const { items } = parseAiAssistRiskResponse(json, new Set(['PROJ-2']));

    expect(items[0].key).toBe('PROJ-2');
  });

  it('strips prose wrapping and extracts the JSON array', () => {
    const json = `Here are the refined risks:\n${JSON.stringify([
      { key: 'PROJ-3', description: 'There is a risk that: ...' },
    ])}\nHope this helps!`;
    const { items, errorMessage } = parseAiAssistRiskResponse(json, new Set(['PROJ-3']));

    expect(errorMessage).toBeNull();
    expect(items).toHaveLength(1);
  });

  it('returns an error when the response contains no JSON array', () => {
    const { items, errorMessage } = parseAiAssistRiskResponse('No JSON here.', new Set(['PROJ-1']));

    expect(items).toHaveLength(0);
    expect(errorMessage).toContain('No JSON array found');
  });

  it('returns an error for malformed JSON', () => {
    const { items, errorMessage } = parseAiAssistRiskResponse('[{ broken }]', new Set(['PROJ-1']));

    expect(items).toHaveLength(0);
    expect(errorMessage).toContain('invalid JSON');
  });

  it('silently skips entries whose keys are not in the valid set', () => {
    const json = JSON.stringify([
      { key: 'OTHER-99', description: 'There is a risk that: ...' },
    ]);
    const { items, errorMessage } = parseAiAssistRiskResponse(json, new Set(['PROJ-1']));

    expect(items).toHaveLength(0);
    expect(errorMessage).toContain('No valid risk updates found');
  });

  it('silently skips entries that are missing a description', () => {
    const json = JSON.stringify([
      { key: 'PROJ-1', riskResponse: 'Accept' },
    ]);
    const { items, errorMessage } = parseAiAssistRiskResponse(json, new Set(['PROJ-1']));

    expect(items).toHaveLength(0);
    expect(errorMessage).toContain('No valid risk updates found');
  });

  it('accepts items without optional riskResponse and priority fields', () => {
    const json = JSON.stringify([
      { key: 'PROJ-4', description: 'There is a risk that: ...' },
    ]);
    const { items, errorMessage } = parseAiAssistRiskResponse(json, new Set(['PROJ-4']));

    expect(errorMessage).toBeNull();
    expect(items[0].riskResponse).toBeUndefined();
    expect(items[0].priority).toBeUndefined();
  });
});

// ── Feature 016 Part 1: the app-level gate is the sole owner of the unlock ──
//
// This panel is rendered on the PI Review tab, where it used to raise a SECOND passphrase modal on
// top of the app-level AiAssistUnlockGate's — the "double lock screen" this feature removes. It must
// now render none of its own, while still reading the shared unlock store for its AI affordance.

describe('RiskManagementSection — AI Assist unlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setAiAssistUnlocked(false); // reset the shared unlock singleton between tests
    mockJiraGet.mockResolvedValue({ issues: [] });
  });

  function renderRiskManagementSection() {
    return render(
      <RiskManagementSection
        projectKey="TBX"
        riskImpactDateFieldId="customfield_11111"
        riskResponseFieldId="customfield_22222"
        selectedPiName="PI 26.3"
      />,
    );
  }

  it('renders no passphrase prompt of its own on Ctrl+Alt+Z — the app-level gate owns the unlock', async () => {
    renderRiskManagementSection();
    await waitFor(() => expect(mockJiraGet).toHaveBeenCalled());

    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true, altKey: true });

    expect(screen.queryByLabelText('Protected tools passphrase')).not.toBeInTheDocument();
    expect(screen.queryByText(/unlock protected tools/i)).not.toBeInTheDocument();
  });

  it('does not re-lock the shared store on Ctrl+Alt+Z — only the app-level gate toggles the unlock', async () => {
    setAiAssistUnlocked(true);
    renderRiskManagementSection();
    await waitFor(() => expect(mockJiraGet).toHaveBeenCalled());

    // Previously this panel had its own toggle, so the app-level gate and this one both fired on a
    // single press — unlocking and immediately re-locking. It must not participate at all now.
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true, altKey: true });

    expect(window.sessionStorage.getItem('tbxAiAssistUnlocked')).toBe('1');
  });

  it('Enhance with AI modal offers copy + paste-back only — no automated exchange button', async () => {
    setAiAssistUnlocked(true);
    mockJiraGet.mockResolvedValue({
      issues: [
        {
          id: '1',
          key: 'TBX-501',
          fields: {
            summary: 'Vendor delivery may slip',
            status: { name: 'Open' },
            priority: { name: 'High' },
            assignee: null,
            duedate: null,
            description: 'There is a risk that the vendor slips.',
          },
        },
      ],
    });
    renderRiskManagementSection();

    fireEvent.click(await screen.findByRole('button', { name: '✦ Enhance with AI' }));

    expect(await screen.findByLabelText('AI Assist risk refinement prompt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run via AI Assist \(auto\)/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy Prompt/i })).toBeInTheDocument();
    expect(screen.getByLabelText('AI Assist risk refinement response')).toBeInTheDocument();
  });

  it('offers a prompt too long for AI Mode\'s message box in parts that each fit AI Mode (GH #499)', async () => {
    setAiAssistUnlocked(true);
    mockJiraGet.mockResolvedValue({
      issues: [{
        id: '1',
        key: 'TBX-501',
        fields: {
          summary: 'Vendor delivery may slip',
          status: { name: 'Open' },
          priority: { name: 'High' },
          assignee: null,
          duedate: null,
          description: 'x'.repeat(ASSISTANT_MESSAGE_CHARACTER_LIMIT + 1),
        },
      }],
    });
    renderRiskManagementSection();

    fireEvent.click(await screen.findByRole('button', { name: '✦ Enhance with AI' }));

    expect(await screen.findByRole('button', { name: /^Copy part 1 of \d+$/ })).toBeInTheDocument();
  });
});
