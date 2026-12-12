// describeAge.test.ts — Proves ages read as proper singular and plural words.

import { describe, expect, it } from 'vitest';

import { describeAge } from './describeAge.ts';

const NOW = 10_000_000_000;
const MINUTE = 60_000;

describe('describeAge', () => {
  it('uses singular and plural correctly', () => {
    expect(describeAge(NOW - MINUTE, NOW)).toBe('1 minute ago');
    expect(describeAge(NOW - 5 * MINUTE, NOW)).toBe('5 minutes ago');
    expect(describeAge(NOW - 60 * MINUTE, NOW)).toBe('1 hour ago');
    expect(describeAge(NOW - 180 * MINUTE, NOW)).toBe('3 hours ago');
    expect(describeAge(NOW, NOW)).toBe('0 minutes ago');
  });
});
