// ReleaseDetailsCard.test.tsx — Proves the card asks only when there is an Implementation task, and fills that task in.

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCrgState } from '../../../views/SnowHub/hooks/useCrgState.ts';
import type { CrgHook } from '../changeDraft.ts';
import { readReleaseDetails } from '../releaseDetails.ts';
import { buildBlankChangeTask } from '../taskCards.ts';
import ReleaseDetailsCard from './ReleaseDetailsCard.tsx';

vi.mock('../../../services/jiraApi.ts', () => ({ jiraGet: vi.fn(async () => []) }));
vi.mock('../../../services/snowApi.ts', () => ({ snowFetch: vi.fn(async () => ({ result: [] })) }));

const BOX_NAME = 'Paste the release details from Confluence';

function Harness() {
  const crg: CrgHook = useCrgState({ storageKey: 'snowWizard:change:release-card-test' });
  const addTask = (shortDescription: string, changeTaskType: string) => crg.actions.addChangeTask({ ...buildBlankChangeTask(crg.state), shortDescription, changeTaskType });
  return (
    <>
      <button type="button" onClick={() => addTask('Deploy', 'implementation')}>add deploy</button>
      <button type="button" onClick={() => addTask('Check it', 'review')}>add checkout</button>
      <ReleaseDetailsCard crg={crg} />
      <output>{crg.state.changeTasks.map((task) => `${task.shortDescription}=${readReleaseDetails(task.description)}`).join('|')}</output>
    </>
  );
}

describe('ReleaseDetailsCard', () => {
  beforeEach(() => localStorage.clear());

  it('stays out of the way until the change has an Implementation task', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('add checkout'));
    expect(screen.queryByRole('textbox', { name: BOX_NAME })).toBeNull();
  });

  it('puts the pasted text on the Implementation task only, and says so', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('add checkout'));
    fireEvent.click(screen.getByText('add deploy'));
    expect(screen.getByText('Not pasted yet. They go on: Deploy.')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: BOX_NAME }), { target: { value: 'tag v1.5.0' } });
    expect((screen.getByRole('textbox', { name: BOX_NAME }) as HTMLTextAreaElement).value).toBe('tag v1.5.0');
    expect(screen.getByText('✓ Added to: Deploy.')).toBeTruthy();
    expect(screen.getByText('Check it=|Deploy=tag v1.5.0')).toBeTruthy();
  });
});
