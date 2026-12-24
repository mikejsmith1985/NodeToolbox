// PromptPartsSender.tsx — The SNow Wizard's one way to hand a prompt to Copilot: copy it part by part, in order.
//
// Owner (2026-12-12): the Wizard used to show the part-by-part panel AND, under it, the whole prompt in a box with its
// own copy button, which read as two ways in and made the paste-back step look like it wanted one paste per part. Now
// there is only this: every prompt is sent as parts — a short one is simply "part 1 of 1" — and the user pastes back
// only Copilot's one final answer. The whole prompt is never shown; when the browser blocks copying, the part being
// copied appears selected for Ctrl+C, and "Save prompt to file" still sends the whole prompt as one attachment.

import { useEffect, useId, useState } from 'react';

import { buildAssistantPromptFile, splitPromptIntoParts } from '../../utils/aiPromptParts.ts';
import { downloadPromptFile, type PromptFile } from '../../utils/downloadPromptFile.ts';
import styles from './WizardShell.module.css';

interface PromptPartsSenderProps {
  /** The whole prompt; it is split into as few Copilot-sized parts as possible (usually one). */
  promptText: string;
  /**
   * Where Copilot's answer goes next, said once the last part is copied — e.g. "Paste that answer below." Omitted
   * where nothing is pasted back (the answer is used in Copilot itself).
   */
  answerDestinationText?: string;
  /** What this prompt is for ("CHG0012345 fix the gaps"), put in the saved file's name. */
  fileLabel?: string;
  /** How a part reaches the clipboard; resolves when copied, rejects when the browser refuses. */
  writeText?: (copiedText: string) => Promise<void>;
  /** How the whole-prompt file reaches the user; defaults to a browser download. */
  saveFile?: (promptFile: PromptFile) => void;
}

/** The modern clipboard write, failing loudly so the manual Ctrl+C fallback can take over. */
async function writeToClipboard(copiedText: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error('The browser offers no clipboard here.');
  await navigator.clipboard.writeText(copiedText);
}

/** Which part is next and which was last copied, kept against the prompt so a new prompt starts at part 1. */
interface PartProgress {
  forPromptText: string;
  nextPartIndex: number;
  lastCopiedPartIndex: number | null;
}

/** What to do now, given the last part copied (null before the first). */
function describeNextMove(lastCopiedPartIndex: number | null, partCount: number, answerDestinationText: string): string {
  if (lastCopiedPartIndex === null) {
    return partCount === 1
      ? 'Copy the prompt, then paste it into a new Copilot chat.'
      : `Copy part 1 of ${partCount}, then paste it into a new Copilot chat.`;
  }
  const copiedPartNumber = lastCopiedPartIndex + 1;
  if (copiedPartNumber === partCount) {
    const copiedWhat = partCount === 1 ? 'Prompt copied' : `Part ${partCount} of ${partCount} copied`;
    return `${copiedWhat} — paste it into Copilot and it answers. ${answerDestinationText}`.trim();
  }
  return `Part ${copiedPartNumber} of ${partCount} copied — paste it into the same Copilot chat, wait for `
    + `"READY FOR PART ${copiedPartNumber + 1}", then copy part ${copiedPartNumber + 1}.`;
}

/** The prompt as numbered parts, one copy button that steps through them, and the whole prompt as a file. */
export default function PromptPartsSender({
  promptText, answerDestinationText = '', fileLabel = '', writeText = writeToClipboard, saveFile = downloadPromptFile,
}: PromptPartsSenderProps) {
  const manualCopyFieldId = useId();
  const [progress, setProgress] = useState<PartProgress>({ forPromptText: promptText, nextPartIndex: 0, lastCopiedPartIndex: null });
  const [manualCopyText, setManualCopyText] = useState<string | null>(null);

  const parts = splitPromptIntoParts(promptText);
  const partCount = parts.length;
  // A different prompt than the one the progress was kept for starts over at part 1, without an effect.
  const currentProgress = progress.forPromptText === promptText
    ? progress
    : { forPromptText: promptText, nextPartIndex: 0, lastCopiedPartIndex: null };
  const shownPartIndex = Math.min(currentProgress.nextPartIndex, partCount - 1);
  const shownPart = parts[shownPartIndex];

  // When the browser refuses the clipboard, the part appears in a box already selected, so Ctrl+C finishes the copy.
  useEffect(() => {
    if (manualCopyText === null) return;
    const manualCopyField = document.getElementById(manualCopyFieldId);
    if (manualCopyField instanceof HTMLTextAreaElement) {
      manualCopyField.focus();
      manualCopyField.select();
    }
  }, [manualCopyText, manualCopyFieldId]);

  function recordCopied(copiedPartIndex: number) {
    setProgress({
      forPromptText: promptText,
      lastCopiedPartIndex: copiedPartIndex,
      nextPartIndex: Math.min(copiedPartIndex + 1, partCount - 1),
    });
  }

  async function copyShownPart() {
    const copiedPartIndex = shownPartIndex;
    try {
      await writeText(shownPart.messageText);
      setManualCopyText(null);
    } catch {
      setManualCopyText(shownPart.messageText);
    }
    // Either way the part is now in the user's hands (copied, or selected for Ctrl+C), so the steps move on.
    recordCopied(copiedPartIndex);
  }

  function showPart(partIndex: number) {
    setManualCopyText(null);
    setProgress({ forPromptText: promptText, nextPartIndex: partIndex, lastCopiedPartIndex: null });
  }

  // The confirmation lives in the line above the button ("Part 1 of 3 copied — …"), so the button can already offer
  // the next part the moment one is copied.
  const copyButtonLabel = `Copy part ${shownPart.partNumber} of ${partCount}`;
  return (
    <div role="group" aria-label="Send the prompt to Copilot">
      {partCount > 1 ? (
        <p className={styles.hint}>
          {`This prompt is too long for one Copilot message, so it goes in ${partCount} parts. Paste every part, in order, `
            + 'into the same Copilot chat. Copilot answers only after the last part.'}
        </p>
      ) : null}
      <p className={styles.hint} aria-live="polite">
        <strong>{describeNextMove(currentProgress.lastCopiedPartIndex, partCount, answerDestinationText)}</strong>
      </p>
      <div className={styles.actions}>
        <button type="button" className={styles.primaryButton} onClick={() => { void copyShownPart(); }}>{copyButtonLabel}</button>
        {partCount > 1 ? (
          <>
            <button type="button" className={styles.linkButton} disabled={shownPartIndex === 0} onClick={() => showPart(shownPartIndex - 1)}>Back a part</button>
            <button type="button" className={styles.linkButton} disabled={shownPartIndex === 0} onClick={() => showPart(0)}>Start over</button>
          </>
        ) : null}
        <button type="button" className={styles.secondaryButton} onClick={() => saveFile(buildAssistantPromptFile(promptText, new Date(), fileLabel))}>Save prompt to file</button>
      </div>
      {manualCopyText !== null ? (
        <>
          <label className={styles.fieldLabel} htmlFor={manualCopyFieldId}>The browser blocked copying — press Ctrl+C to copy this part</label>
          <textarea id={manualCopyFieldId} className={styles.inputField} readOnly rows={6} value={manualCopyText} />
        </>
      ) : null}
    </div>
  );
}
