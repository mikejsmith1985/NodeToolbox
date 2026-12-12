// BookmarkInstall.test.tsx — Proves the bookmark is offered for dragging (a click here does nothing) with the bar tip.

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import BookmarkInstall from './BookmarkInstall.tsx';

describe('BookmarkInstall', () => {
  it('offers a javascript: link that does nothing when clicked, a picture and the Ctrl+Shift+B tip', () => {
    render(<BookmarkInstall />);
    const bookmarkLink = screen.getByText('SNow Wizard', { selector: 'a' });
    expect(bookmarkLink.getAttribute('href')).toMatch(/^javascript:/);
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    bookmarkLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(screen.getByRole('img', { name: /bookmarks bar/ })).toBeTruthy();
    expect(screen.getByText(/Press Ctrl\+Shift\+B/)).toBeTruthy();
  });
});
