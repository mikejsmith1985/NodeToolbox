// PromptRound.test.tsx — Proves the round shows the prompt to copy and hands the pasted reply to its reader.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import PromptRound from './PromptRound.tsx';

describe('PromptRound', () => {
  it('sends the prompt only part by part — no whole-prompt box — and asks back for one answer (owner, 2026-12-12)', () => {
    const longPrompt = Array.from({ length: 300 }, (_unused, lineIndex) => `line ${lineIndex} ${'w'.repeat(60)}`).join('\n');
    render(<PromptRound promptText={longPrompt} readButtonLabel="Read the reply" onReadReply={vi.fn(() => '')} />);
    expect(screen.getByRole('button', { name: /^Copy part 1 of \d+$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy the prompt' })).toBeNull();
    expect(screen.queryByDisplayValue(longPrompt)).toBeNull();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('shows a short prompt as part 1 of 1, the same way', () => {
    render(<PromptRound promptText="Review this change" readButtonLabel="Read the reply" onReadReply={vi.fn(() => '')} />);
    expect(screen.getByRole('button', { name: 'Copy part 1 of 1' })).toBeTruthy();
  });

  it("names Copilot, the team's assistant, in every step, never a generic AI assistant", () => {
    render(<PromptRound promptText="Review this change" readButtonLabel="Read the reply" onReadReply={vi.fn(() => ({ message: 'x', followUpPrompt: 'again' }))} />);
    expect(screen.getByText('1. Send the prompt to Copilot')).toBeTruthy();
    expect(screen.getByLabelText('2. Paste Copilot’s answer here')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));
    expect(screen.getByLabelText('Follow-up for the same Copilot chat')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/AI assistant|AI chat|the assistant/);
  });

  it('offers the prompt, waits for a reply, then reports what the reader said', () => {
    const onReadReply = vi.fn(() => 'Read 2 suggestions.');
    render(<PromptRound promptText="Review this change" readButtonLabel="Read the reply" onReadReply={onReadReply} />);

    expect(screen.getByRole('button', { name: 'Copy part 1 of 1' })).toBeTruthy();
    // Nothing to press until text is typed by hand: a pasted reply is read by itself.
    expect(screen.queryByRole('button', { name: 'Read the reply' })).toBeNull();

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'VERDICT: READY' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));
    expect(onReadReply).toHaveBeenCalledWith('VERDICT: READY');
    expect(screen.getByRole('status').textContent).toBe('Read 2 suggestions.');
  });

  it('offers a follow-up to copy when the reply strayed, and clears the box so the next reply is read on paste (GH #499)', () => {
    const onReadReply = vi.fn(() => ({ message: 'No timings could be read.', followUpPrompt: 'Your last reply was not in the form I need.' }));
    render(<PromptRound promptText="Time these" readButtonLabel="Read the reply" onReadReply={onReadReply} />);

    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'CTASK01 | 13:00 | 14:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));

    expect(screen.getByRole('status').textContent).toBe('No timings could be read.');
    expect((screen.getByLabelText('Follow-up for the same Copilot chat') as HTMLTextAreaElement).value).toBe('Your last reply was not in the form I need.');
    expect(screen.getByRole('button', { name: 'Copy the follow-up' })).toBeTruthy();
    expect((screen.getByLabelText(/Paste Copilot/) as HTMLTextAreaElement).value).toBe('');

    onReadReply.mockReturnValueOnce({ message: 'Every task is timed.', followUpPrompt: '' });
    fireEvent.change(screen.getByLabelText(/Paste Copilot/), { target: { value: 'T1 | 30 | 15 | 20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the reply' }));
    expect(screen.queryByLabelText('Follow-up for the same Copilot chat')).toBeNull();
  });

  it('pastes the reply from the clipboard and reads it in one click, and says so when the browser will not share it', async () => {
    const onReadReply = vi.fn(() => 'Read 3 fields.');
    const readText = vi.fn(async () => 'BACKOUT_PLAN: 1. Redeploy v1');
    Object.defineProperty(navigator, 'clipboard', { value: { readText, writeText: vi.fn(async () => undefined) }, configurable: true });
    render(<PromptRound promptText="Prompt" readButtonLabel="Read the reply" onReadReply={onReadReply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste from clipboard' }));
    await screen.findByText('Read 3 fields.');
    expect(onReadReply).toHaveBeenCalledWith('BACKOUT_PLAN: 1. Redeploy v1');
    expect((screen.getByLabelText(/Paste Copilot/) as HTMLTextAreaElement).value).toBe('BACKOUT_PLAN: 1. Redeploy v1');

    readText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: 'Paste from clipboard' }));
    await screen.findByText(/would not share the clipboard/);
    expect(document.activeElement).toBe(screen.getByLabelText(/Paste Copilot/));
  });

  it('stops waiting for a clipboard the browser never answers, and puts the cursor in the reply box', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { readText: vi.fn(() => new Promise<string>(() => undefined)) }, configurable: true });
    render(<PromptRound promptText="Prompt" readButtonLabel="Read the reply" onReadReply={vi.fn(() => '')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste from clipboard' }));
    await screen.findByText(/press Ctrl\+V now/, undefined, { timeout: 4000 });
    expect(document.activeElement).toBe(screen.getByLabelText(/Paste Copilot/));
  });

  it('reads a reply pasted into the empty box straight away', () => {
    const onReadReply = vi.fn(() => 'Read 1 field.');
    render(<PromptRound promptText="Prompt" readButtonLabel="Read the reply" onReadReply={onReadReply} />);
    fireEvent.paste(screen.getByLabelText(/Paste Copilot/), { clipboardData: { getData: () => 'SUMMARY: x' } });
    expect(onReadReply).toHaveBeenCalledWith('SUMMARY: x');
    expect(screen.getByRole('status').textContent).toBe('Read 1 field.');
  });

  it('leaves no button to press after a paste, and a second paste replaces a reply that was refused (GH #544)', () => {
    const onReadReply = vi.fn(() => 'Nothing could be read.');
    render(<PromptRound promptText="Prompt" readButtonLabel="Read the reply" onReadReply={onReadReply} />);
    const replyBox = screen.getByLabelText(/Paste Copilot/) as HTMLTextAreaElement;
    fireEvent.paste(replyBox, { clipboardData: { getData: () => 'wrong reply' } });
    expect(screen.queryByRole('button', { name: 'Read the reply' })).toBeNull();
    fireEvent.paste(replyBox, { clipboardData: { getData: () => 'right reply' } });
    expect(onReadReply).toHaveBeenLastCalledWith('right reply');
    expect(replyBox.value).toBe('right reply');
  });
});
