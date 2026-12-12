// promptPartsTestSupport.ts — Test helper: reads the prompt a PromptPartsSender hands out, the way a user gets it —
// by pressing "Copy part n of N" until every part is copied — since the Wizard no longer shows the whole prompt.

import { act, fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';

const COPY_PART_BUTTON_NAME = /^Copy part (\d+) of (\d+)$/;

/**
 * Copies every part of the (first, or the given) prompt sender's prompt through a stubbed clipboard and returns the
 * copied messages joined, so a test can check what the prompt says.
 */
export async function copyEveryPromptPart(senderIndex = 0): Promise<string> {
  const copiedTexts: string[] = [];
  const writeText = vi.fn(async (copiedText: string) => { copiedTexts.push(copiedText); });
  Object.defineProperty(navigator, 'clipboard', { value: { ...navigator.clipboard, writeText }, configurable: true });
  const sender = screen.getAllByRole('group', { name: 'Send the prompt to Copilot' })[senderIndex];
  const firstLabel = within(sender).getByRole('button', { name: COPY_PART_BUTTON_NAME }).textContent ?? '';
  const partCount = Number(COPY_PART_BUTTON_NAME.exec(firstLabel)?.[2] ?? '1');
  for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
    const copyButton = within(sender).getByRole('button', { name: `Copy part ${partNumber} of ${partCount}` });
    await act(async () => { fireEvent.click(copyButton); });
  }
  return copiedTexts.join('\n');
}
