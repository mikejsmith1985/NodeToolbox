// PromptRound.tsx — One copy-the-prompt / paste-the-reply round, laid out as numbered steps on the page.
//
// The same round trip as Toolbox's AiAssistPromptModal (copy out, paste back, the round's own handler reads it),
// drawn inline in the Wizard's style. The prompt goes out only through PromptPartsSender — part 1 of 1 for a short
// prompt — and exactly one thing comes back: Copilot's final answer. Nothing is sent anywhere by itself.

import { useId, useState, type ClipboardEvent } from 'react';

import CopyButton from '../shell/CopyButton.tsx';
import PromptPartsSender from '../shell/PromptPartsSender.tsx';
import styles from './ChangeWizard.module.css';

/** What a reader says about a reply, and — when the reply strayed from the asked-for form — a follow-up to send. */
export interface PromptRoundOutcome {
  message: string;
  /** A short prompt for the same Copilot chat asking for the form again; '' when none is needed. */
  followUpPrompt: string;
}

interface PromptRoundProps {
  promptText: string;
  readButtonLabel: string;
  /** What this prompt is for, put in the saved file's name so one round's file is never taken for another's. */
  fileLabel?: string;
  /** Reads the pasted reply and returns what to tell the user, with a follow-up when the reply strayed. */
  onReadReply: (replyText: string) => string | PromptRoundOutcome;
}

const CLIPBOARD_BLOCKED_TEXT = 'The browser would not share the clipboard with this file. The reply box is ready — press Ctrl+V now.';
/**
 * A page opened from a file often gets no clipboard prompt at all, so the browser's answer never comes (owner: "paste
 * doesn't actually paste anything"). After this long the button stops waiting and hands over to Ctrl+V.
 */
const CLIPBOARD_WAIT_MS = 2000;
const CLIPBOARD_EMPTY_TEXT = 'The clipboard is empty. Copy Copilot’s whole reply first.';

/** The clipboard's text, or null when the browser will not share it (no permission, or not supported). */
async function readClipboardText(waitMs = CLIPBOARD_WAIT_MS): Promise<string | null> {
  if (!navigator.clipboard?.readText) return null;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<null>((resolve) => { timeoutId = setTimeout(() => resolve(null), waitMs); });
  try {
    return await Promise.race([navigator.clipboard.readText(), giveUp]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Copy the prompt, paste Copilot's reply, read it. */
export default function PromptRound({ promptText, readButtonLabel, fileLabel, onReadReply }: PromptRoundProps) {
  const replyFieldId = useId();
  const followUpFieldId = useId();
  const [replyText, setReplyText] = useState('');
  // The reply last handed to the reader; while the box still holds it, there is nothing left to press.
  const [lastReadText, setLastReadText] = useState('');
  const [statusText, setStatusText] = useState('');
  const [followUpPrompt, setFollowUpPrompt] = useState('');

  const hasUnreadText = replyText.trim() !== '' && replyText !== lastReadText;

  /**
   * Hands a reply to the reader and shows its verdict. A reply that strayed brings a follow-up (GH #499); the reply box
   * is then emptied, so the follow-up's answer is read the moment it is pasted.
   */
  function readReply(pastedReply: string) {
    setLastReadText(pastedReply);
    const outcome = onReadReply(pastedReply);
    const { message, followUpPrompt: nextFollowUp } = typeof outcome === 'string' ? { message: outcome, followUpPrompt: '' } : outcome;
    setStatusText(message);
    setFollowUpPrompt(nextFollowUp);
    if (nextFollowUp !== '') setReplyText('');
  }

  /** One click instead of select-all and paste: takes the clipboard's text and reads it straight away. */
  async function pasteAndRead() {
    const clipboardText = await readClipboardText();
    if (clipboardText === null) {
      // The cursor goes into the reply box, so the Ctrl+V the message asks for lands there and is read at once.
      document.getElementById(replyFieldId)?.focus();
      setStatusText(CLIPBOARD_BLOCKED_TEXT);
      return;
    }
    if (clipboardText.trim() === '') { setStatusText(CLIPBOARD_EMPTY_TEXT); return; }
    setReplyText(clipboardText);
    readReply(clipboardText);
  }

  /**
   * A paste is the whole reply, so it is read straight away — no second button. It replaces a reply that was already read:
   * added to the end of a refused one, the new reply was never read by itself. Only text typed by hand is left alone.
   */
  function handleReplyPaste(pasteEvent: ClipboardEvent<HTMLTextAreaElement>) {
    if (hasUnreadText) return;
    const pastedText = pasteEvent.clipboardData.getData('text');
    if (pastedText.trim() === '') return;
    pasteEvent.preventDefault();
    setReplyText(pastedText);
    readReply(pastedText);
  }

  return (
    <div className={styles.card}>
      <p className={styles.fieldLabel}>1. Send the prompt to Copilot</p>
      <PromptPartsSender promptText={promptText} fileLabel={fileLabel} answerDestinationText="Paste that answer in step 2." />
      <label className={styles.fieldLabel} htmlFor={replyFieldId}>2. Paste Copilot’s answer here</label>
      <p className={styles.hint}>It is used as soon as you paste it.</p>
      <textarea id={replyFieldId} className={styles.textArea} value={replyText} onPaste={handleReplyPaste}
        onChange={(changeEvent) => setReplyText(changeEvent.target.value)} />
      <div className={styles.buttonRow}>
        <button type="button" className={styles.actionButton} onClick={() => { void pasteAndRead(); }}>Paste from clipboard</button>
        {hasUnreadText ? <button type="button" className={styles.secondaryButton} onClick={() => readReply(replyText)}>{readButtonLabel}</button> : null}
      </div>
      {statusText ? <p className={styles.hint} role="status">{statusText}</p> : null}
      {followUpPrompt ? (
        <>
          <label className={styles.fieldLabel} htmlFor={followUpFieldId}>Follow-up for the same Copilot chat</label>
          <textarea id={followUpFieldId} className={styles.textArea} readOnly value={followUpPrompt} />
          <div className={styles.buttonRow}><CopyButton text={followUpPrompt} label="Copy the follow-up" fallbackTargetId={followUpFieldId} /></div>
        </>
      ) : null}
    </div>
  );
}
