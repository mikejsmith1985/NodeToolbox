// lastScopeChoice.test.ts — Proves the last project and release are saved, read back, and never break the Wizard when storage is empty, garbled or refused.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LAST_SCOPE_STORAGE_KEY, loadLastScopeChoice, saveLastScopeChoice } from './lastScopeChoice.ts';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('lastScopeChoice', () => {
  it('starts blank when nothing was saved', () => {
    expect(loadLastScopeChoice()).toEqual({ projectKey: '', fixVersion: '' });
  });

  it('reads back what was saved', () => {
    saveLastScopeChoice({ projectKey: 'ENCUC', fixVersion: '2026Oct14' });
    expect(loadLastScopeChoice()).toEqual({ projectKey: 'ENCUC', fixVersion: '2026Oct14' });
  });

  it('starts blank when the saved text is garbled or the wrong shape', () => {
    localStorage.setItem(LAST_SCOPE_STORAGE_KEY, '{not json');
    expect(loadLastScopeChoice()).toEqual({ projectKey: '', fixVersion: '' });
    localStorage.setItem(LAST_SCOPE_STORAGE_KEY, JSON.stringify({ projectKey: 5 }));
    expect(loadLastScopeChoice()).toEqual({ projectKey: '', fixVersion: '' });
  });

  it('does not throw when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => saveLastScopeChoice({ projectKey: 'ENCUC', fixVersion: '' })).not.toThrow();
    expect(loadLastScopeChoice()).toEqual({ projectKey: '', fixVersion: '' });
  });
});
