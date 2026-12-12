// PromptPartsSender.test.tsx — Proves every Wizard prompt goes out as numbered parts (a short one as "part 1 of 1"),
// the whole prompt is never shown, and a blocked clipboard still leaves the part ready for Ctrl+C.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { splitPromptIntoParts } from '../../utils/aiPromptParts.ts';
import PromptPartsSender from './PromptPartsSender.tsx';

afterEach(() => cleanup());

/** A prompt of numbered lines long enough to need several Copilot parts. */
const LONG_PROMPT = Array.from({ length: 600 }, (_unused, lineIndex) => `line ${lineIndex} ${'w'.repeat(60)}`).join('\n');

describe('PromptPartsSender', () => {
  it('sends a short prompt as part 1 of 1, and never shows the prompt itself', async () => {
    const writeText = vi.fn(async () => undefined);
    render(<PromptPartsSender promptText="Review this change" answerDestinationText="Paste that answer in step 2." writeText={writeText} />);
    expect(screen.getByText('Copy the prompt, then paste it into a new Copilot chat.')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back a part' })).toBeNull();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy part 1 of 1' })); });
    expect(writeText).toHaveBeenCalledWith('Review this change');
    expect(screen.getByText('Prompt copied — paste it into Copilot and it answers. Paste that answer in step 2.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy part 1 of 1' })).toBeTruthy();
  });

  it('steps through a long prompt part by part, then says where the one answer goes', async () => {
    const writeText = vi.fn(async () => undefined);
    const expectedParts = splitPromptIntoParts(LONG_PROMPT);
    const partCount = expectedParts.length;
    expect(partCount).toBeGreaterThan(1);
    render(<PromptPartsSender promptText={LONG_PROMPT} answerDestinationText="Paste that answer below." writeText={writeText} />);
    expect(screen.getByText(new RegExp(`goes in ${partCount} parts`))).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` })); });
    expect(writeText).toHaveBeenLastCalledWith(expectedParts[0].messageText);
    expect(screen.getByText(/wait for "READY FOR PART 2"/)).toBeTruthy();
    for (let partNumber = 2; partNumber <= partCount; partNumber += 1) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: `Copy part ${partNumber} of ${partCount}` })); });
    }
    expect(writeText).toHaveBeenLastCalledWith(expectedParts[partCount - 1].messageText);
    expect(screen.getByText(`Part ${partCount} of ${partCount} copied — paste it into Copilot and it answers. Paste that answer below.`)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('button', { name: `Copy part 1 of ${partCount}` })).toBeTruthy();
  });

  it('shows the part selected for Ctrl+C when the browser blocks the clipboard', async () => {
    const writeText = vi.fn(async () => { throw new Error('blocked'); });
    render(<PromptPartsSender promptText="Review this change" writeText={writeText} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy part 1 of 1' })); });
    const manualField = screen.getByLabelText(/press Ctrl\+C/) as HTMLTextAreaElement;
    expect(manualField.value).toBe('Review this change');
    expect(document.activeElement).toBe(manualField);
  });

  it('saves the whole prompt as one file to attach in Copilot', () => {
    const saveFile = vi.fn();
    render(<PromptPartsSender promptText={LONG_PROMPT} writeText={vi.fn(async () => undefined)} saveFile={saveFile} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save prompt to file' }));
    expect(saveFile).toHaveBeenCalledTimes(1);
  });
});
