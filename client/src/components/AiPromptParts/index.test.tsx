// index.test.tsx (AiPromptParts) — Proves a prompt too long for one Copilot message is walked through part by part.

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { splitPromptIntoParts } from '../../utils/aiPromptParts.ts';
import { AiPromptParts } from './index.tsx';

afterEach(() => cleanup());

/** A prompt of numbered lines long enough to need several Copilot parts. */
const LONG_PROMPT = Array.from({ length: 600 }, (_unused, lineIndex) => `line ${lineIndex} ${'w'.repeat(60)}`).join('\n');

describe('AiPromptParts', () => {
  it('shows nothing for a prompt short enough to paste', () => {
    const { container } = render(<AiPromptParts promptText="Short prompt" />);
    expect(container.innerHTML).toBe('');
  });

  it('never mentions Google AI Mode — the team uses Copilot', () => {
    render(<AiPromptParts promptText={LONG_PROMPT} writeText={vi.fn()} />);
    expect(document.body.textContent).not.toMatch(/AI Mode|Google/);
    expect(screen.getByRole('group', { name: 'Send the prompt to Copilot in parts' })).toBeTruthy();
  });

  it('copies one part at a time, stepping on to the next, and says when all are copied', () => {
    const writeText = vi.fn();
    const expectedParts = splitPromptIntoParts(LONG_PROMPT);
    const partCount = expectedParts.length;
    render(<AiPromptParts promptText={LONG_PROMPT} writeText={writeText} />);

    expect(screen.getByText(`Too long for one Copilot message — send it in ${partCount} parts`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` }));
    expect(writeText).toHaveBeenLastCalledWith(expectedParts[0].messageText);
    expect(screen.getByText(new RegExp(`^Part 1 of ${partCount} copied — paste it into Copilot, wait for "READY FOR PART 2"`))).toBeTruthy();
    expect(screen.getByRole('button', { name: `Copy part 2 of ${partCount}` })).toBeTruthy();

    for (let partNumber = 2; partNumber <= partCount; partNumber += 1) {
      fireEvent.click(screen.getByRole('button', { name: `Copy part ${partNumber} of ${partCount}` }));
    }
    expect(writeText).toHaveBeenLastCalledWith(expectedParts[partCount - 1].messageText);
    expect(screen.getByText(new RegExp(`^Part ${partCount} of ${partCount} copied — paste it into Copilot; it answers now`))).toBeTruthy();
  });

  it('goes back a part, or starts over at part 1', () => {
    const partCount = splitPromptIntoParts(LONG_PROMPT).length;
    render(<AiPromptParts promptText={LONG_PROMPT} writeText={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` }));
    fireEvent.click(screen.getByRole('button', { name: `Copy part 2 of ${partCount}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Back a part' }));
    expect(screen.getByRole('button', { name: `Copy part 2 of ${partCount}` })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` })).toBeTruthy();
  });

  it('starts again at part 1 when the prompt changes', () => {
    const partCount = splitPromptIntoParts(LONG_PROMPT).length;
    const { rerender } = render(<AiPromptParts promptText={LONG_PROMPT} writeText={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` }));
    rerender(<AiPromptParts promptText={`${LONG_PROMPT}\nmore`} writeText={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Copy part 1 of \d+$/ })).toBeTruthy();
  });

  it('saves the whole prompt to a dated text file', async () => {
    const saveFile = vi.fn();
    render(<AiPromptParts promptText={LONG_PROMPT} writeText={vi.fn()} saveFile={saveFile} />);

    fireEvent.click(screen.getByRole('button', { name: /Save prompt to file/ }));

    expect(saveFile).toHaveBeenCalledTimes(1);
    const savedFile = saveFile.mock.calls[0][0] as { fileName: string; blob: Blob };
    expect(savedFile.fileName).toMatch(/^copilot-prompt-\d{4}-\d{2}-\d{2}_\d{4}\.txt$/);
    expect(await savedFile.blob.text()).toBe(LONG_PROMPT);
  });
});
