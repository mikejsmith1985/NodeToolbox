// aiPromptParts.test.ts — Proves a prompt too long for one Copilot message becomes parts that each fit, with nothing
// lost, every part but the last asking for "READY".

import { describe, expect, it } from 'vitest';

import {
  ASSISTANT_MESSAGE_CHARACTER_LIMIT,
  buildAssistantPromptFile,
  isPromptTooLongForOneMessage,
  measureAssistantMessage,
  splitPromptIntoParts,
} from './aiPromptParts.ts';

/** A prompt of numbered lines, each about 70 characters — the shape of the app's real prompts. */
function buildLongPrompt(lineCount: number): string {
  return Array.from({ length: lineCount }, (_unused, lineIndex) => `line ${lineIndex} ${'w'.repeat(60)}`).join('\n');
}

describe('measureAssistantMessage', () => {
  it('counts a line break twice, in case the box counts it as two characters', () => {
    expect(measureAssistantMessage('ab\ncd')).toBe(6);
  });
});

describe('isPromptTooLongForOneMessage', () => {
  it("is false up to Copilot's 16,000-character box and true past it", () => {
    expect(ASSISTANT_MESSAGE_CHARACTER_LIMIT).toBe(16_000);
    expect(isPromptTooLongForOneMessage('x'.repeat(16_000))).toBe(false);
    expect(isPromptTooLongForOneMessage('x'.repeat(16_001))).toBe(true);
  });
});

describe('splitPromptIntoParts', () => {
  it('leaves a prompt that fits as one message, unchanged and unheaded', () => {
    expect(splitPromptIntoParts('Write the change.')).toEqual([{ partNumber: 1, messageText: 'Write the change.', bodyText: 'Write the change.' }]);
  });

  it('packs a 57,000-character prompt into parts that each fit the box, losing nothing', () => {
    const promptText = buildLongPrompt(800);
    const parts = splitPromptIntoParts(promptText);
    parts.forEach((part) => expect(measureAssistantMessage(part.messageText)).toBeLessThanOrEqual(ASSISTANT_MESSAGE_CHARACTER_LIMIT));
    expect(parts.map((part) => part.bodyText).join('')).toBe(promptText);
    // Packed full, not halved: within a few parts of the least possible.
    expect(parts.length).toBeLessThanOrEqual(Math.ceil(measureAssistantMessage(promptText) / 15_800) + 1);
  });

  it('breaks at line ends, so no line of the prompt is split across two parts', () => {
    const parts = splitPromptIntoParts(buildLongPrompt(800));
    parts.slice(0, -1).forEach((part) => expect(part.bodyText.endsWith('\n')).toBe(true));
  });

  it('explains the exchange in part 1, asks for READY on every part but the last, and answers on the last', () => {
    const parts = splitPromptIntoParts(buildLongPrompt(800));
    const partCount = parts.length;
    expect(parts[0].messageText).toMatch(new RegExp(`^PART 1 OF ${partCount}\\. My request is too long for one message`));
    expect(parts[0].messageText).toMatch(/Do not answer yet/);
    expect(parts[1].messageText).toMatch(new RegExp(`^PART 2 OF ${partCount}, continued\\.`));
    expect(parts[1].messageText).toMatch(/\(End of part 2 of \d+\. Reply only "READY FOR PART 3"\.\)$/);
    expect(parts[partCount - 1].messageText).toMatch(new RegExp(`^PART ${partCount} OF ${partCount}, the last part\\. You now have my whole request: answer it now`));
    expect(parts[partCount - 1].messageText).not.toContain('READY FOR PART');
  });

  it('cuts even one enormous line without losing a character', () => {
    const promptText = 'x'.repeat(40_000);
    const parts = splitPromptIntoParts(promptText);
    parts.forEach((part) => expect(measureAssistantMessage(part.messageText)).toBeLessThanOrEqual(ASSISTANT_MESSAGE_CHARACTER_LIMIT));
    expect(parts.map((part) => part.bodyText).join('')).toBe(promptText);
  });
});

describe('buildAssistantPromptFile', () => {
  it('wraps the whole prompt in a dated .txt file, losing nothing', async () => {
    const promptFile = buildAssistantPromptFile('Line one\nLine two', new Date('2026-11-12T13:05:00'));
    expect(promptFile.fileName).toBe('copilot-prompt-2026-11-12_1305.txt');
    expect(promptFile.blob.type).toBe('text/plain');
    expect(await promptFile.blob.text()).toBe('Line one\nLine two');
  });

  it('pads single-digit months, days, hours and minutes to two digits', () => {
    const promptFile = buildAssistantPromptFile('x', new Date('2026-01-09T08:07:00'));
    expect(promptFile.fileName).toBe('copilot-prompt-2026-01-09_0807.txt');
  });

  it('puts what the prompt is for into the file name, so two rounds are never mixed up (GH #544)', () => {
    const savedFile = buildAssistantPromptFile('prompt', new Date(2026, 11, 24, 17, 3), 'CHG0053677 Fix the gaps');
    expect(savedFile.fileName).toBe('copilot-prompt-CHG0053677-Fix-the-gaps-2026-12-24_1703.txt');
  });
});
