// BookmarkInstall.tsx — The draggable SNow Wizard bookmark with a tiny picture of where the bookmarks bar is, shown on
// Connect (first run) and in Settings, so nobody has to hunt for it.

import { useMemo } from 'react';

import { BookmarkletInstallLink } from '../../components/BookmarkletInstallLink/index.tsx';
import { buildBookmarkHref } from '../transport/bookmarkPayload.ts';
import { WIZARD_CHANNEL_NAME } from '../wizardDefaults.ts';
import styles from './WizardShell.module.css';

/** A small browser window: address bar, the bookmarks bar just under it, and an arrow dropping the button onto it. */
function BookmarksBarPicture() {
  return (
    <svg className={styles.bookmarkPicture} viewBox="0 0 240 90" role="img" aria-label="A browser window. The bookmarks bar is the thin row just under the address bar.">
      <rect x="2" y="2" width="236" height="86" rx="6" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="10" y="10" width="220" height="16" rx="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <text x="18" y="22" fontSize="9" fill="currentColor">https://...</text>
      <rect x="6" y="30" width="228" height="16" fill="currentColor" opacity="0.12" />
      <text x="12" y="42" fontSize="9" fill="currentColor">Your bookmarks bar</text>
      <rect x="150" y="32" width="76" height="12" rx="3" fill="currentColor" opacity="0.5" />
      <text x="156" y="42" fontSize="8" fill="#fff">SNow Wizard</text>
      <path d="M188 78 L188 54 M182 60 L188 52 L194 60" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** The draggable button, the picture, and the keyboard tip for showing the bar. */
export default function BookmarkInstall() {
  const bookmarkHref = useMemo(() => buildBookmarkHref({ channelName: WIZARD_CHANNEL_NAME }), []);
  return (
    <>
      <p className={styles.hint}>
        Drag this button up onto your bookmarks bar. You only do this once. Do not click it here.
      </p>
      {/* Dragged, never followed, on this page: a click here does nothing. */}
      <BookmarkletInstallLink bookmarkletCode={bookmarkHref} className={styles.bookmarkLink} title="Drag me to your bookmarks bar"
        onClick={(clickEvent) => clickEvent.preventDefault()}>SNow Wizard</BookmarkletInstallLink>
      <BookmarksBarPicture />
      <p className={styles.hint}>Can't see the bookmarks bar? Press Ctrl+Shift+B to show it.</p>
    </>
  );
}
