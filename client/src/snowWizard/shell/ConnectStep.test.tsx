// ConnectStep.test.tsx — Proves the Connect screen is a checklist that shows one action at a time: the bookmark first,
// then ServiceNow, then Jira, with a countdown while it waits for the bookmark click.

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BOOKMARK_DONE_STORAGE_KEY, saveIsBookmarkDone } from './bookmarkSetup.ts';
import ConnectStep from './ConnectStep.tsx';
import type { ConnectionState } from './wizardConnectionStore.ts';

const CONNECTED_SNOW: ConnectionState = { status: 'connected', identity: 'Smith, Jane', detail: '' };
const NOT_CONNECTED: ConnectionState = { status: 'notConnected', identity: '', detail: '' };
const CONNECTING: ConnectionState = { status: 'connecting', identity: '', detail: '' };
const SNOW_URL = 'https://acme.service-now.com';
const JIRA_URL = 'https://jira.example.com';

function renderConnectStep(overrides: Partial<ComponentProps<typeof ConnectStep>> = {}) {
  const handlers = { onConnectSnow: vi.fn(), onConnectJira: vi.fn(), onOpenSettings: vi.fn() };
  render(<ConnectStep snowState={NOT_CONNECTED} jiraState={NOT_CONNECTED} snowUrl={SNOW_URL} jiraUrl={JIRA_URL} {...handlers} {...overrides} />);
  return handlers;
}

beforeEach(() => localStorage.removeItem(BOOKMARK_DONE_STORAGE_KEY));
afterEach(() => localStorage.removeItem(BOOKMARK_DONE_STORAGE_KEY));

describe('ConnectStep', () => {
  it('first shows only the bookmark step, with the pop-up note, and no Connect button', () => {
    renderConnectStep();
    expect(screen.getByText('Put the SNow Wizard button on your bookmarks bar')).toBeTruthy();
    expect(screen.getByText(/must allow pop-ups/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect ServiceNow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect Jira' })).toBeNull();
  });

  it('remembers "I\'ve done this" and then offers ServiceNow as the one primary action', () => {
    renderConnectStep();
    fireEvent.click(screen.getByRole('button', { name: "I've done this" }));
    expect(localStorage.getItem(BOOKMARK_DONE_STORAGE_KEY)).toBe('yes');
    expect(screen.getByRole('button', { name: 'Connect ServiceNow' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Jira' })).toBeNull();
  });

  it('skips the bookmark step for people who already have it, and can show it again', () => {
    saveIsBookmarkDone(true);
    renderConnectStep();
    expect(screen.getByRole('button', { name: 'Connect ServiceNow' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show me the bookmark again' }));
    expect(screen.getByText('Put the SNow Wizard button on your bookmarks bar')).toBeTruthy();
  });

  it('after ServiceNow connects, Jira becomes the next action and names who is signed in', () => {
    saveIsBookmarkDone(true);
    const handlers = renderConnectStep({ snowState: CONNECTED_SNOW });
    expect(screen.getByText(/ServiceNow: connected as Smith, Jane/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect ServiceNow' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Jira' }));
    expect(handlers.onConnectJira).toHaveBeenCalledTimes(1);
  });

  it('lets people connect Jira first through a secondary link', () => {
    saveIsBookmarkDone(true);
    renderConnectStep();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Jira first instead' }));
    expect(screen.getByRole('button', { name: 'Connect Jira' })).toBeTruthy();
  });

  describe('while waiting for the bookmark click', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('counts down the hello window and offers to open the system again', () => {
      saveIsBookmarkDone(true);
      const handlers = renderConnectStep({ snowState: CONNECTING, helloTimeoutMs: 180_000 });
      expect(screen.getByText(/bookmark in that tab only/).textContent).toContain('Time left: 3:00');
      act(() => { vi.advanceTimersByTime(5000); });
      expect(screen.getByText(/bookmark in that tab only/).textContent).toContain('Time left: 2:55');
      fireEvent.click(screen.getByRole('button', { name: "Didn't work? Open ServiceNow again" }));
      expect(handlers.onConnectSnow).toHaveBeenCalled();
    });
  });

  it('shows the reason when a system could not connect', () => {
    saveIsBookmarkDone(true);
    renderConnectStep({ snowState: { status: 'notConnected', identity: '', detail: 'no hello within 180s' } });
    expect(screen.getByText(/no hello within 180s/)).toBeTruthy();
  });

  it('keeps Settings reachable for a wrong address', () => {
    const handlers = renderConnectStep();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(handlers.onOpenSettings).toHaveBeenCalled();
  });
});
