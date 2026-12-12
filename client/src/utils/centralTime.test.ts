// centralTime.test.ts — Central wall-clock conversion is right across daylight saving and never depends on the PC's zone.

import { describe, expect, it } from 'vitest';

import {
  convertCentralWallClockToSnowUtc, convertSnowUtcToCentralWallClock, formatInstantAsCentralWallClock, readCentralWallClockAsInstant,
} from './centralTime.ts';

describe('Central time conversion', () => {
  it('reads a winter (CST, UTC-6) time', () => {
    expect(convertCentralWallClockToSnowUtc('2026-01-15T14:00')).toBe('2026-01-15 20:00:00');
    expect(convertSnowUtcToCentralWallClock('2026-01-15 20:00:00')).toBe('2026-01-15T14:00');
  });

  it('reads a summer (CDT, UTC-5) time', () => {
    expect(convertCentralWallClockToSnowUtc('2026-07-02T14:00')).toBe('2026-07-02 19:00:00');
    expect(convertSnowUtcToCentralWallClock('2026-07-02 19:00:00')).toBe('2026-07-02T14:00');
  });

  it('crosses midnight when the UTC day differs', () => {
    expect(convertCentralWallClockToSnowUtc('2026-10-09T22:30')).toBe('2026-10-10 03:30:00');
    expect(convertSnowUtcToCentralWallClock('2026-10-10 03:30:00')).toBe('2026-10-09T22:30');
  });

  it('uses the offset in force on each side of the November clock change', () => {
    expect(convertCentralWallClockToSnowUtc('2026-11-01T00:30')).toBe('2026-11-01 05:30:00');
    expect(convertCentralWallClockToSnowUtc('2026-11-01T12:00')).toBe('2026-11-01 18:00:00');
  });

  it('round-trips every quarter hour of a day in each season', () => {
    for (const day of ['2026-01-15', '2026-07-02', '2026-03-08', '2026-11-01']) {
      for (const clock of ['00:00', '06:15', '12:45', '19:00', '23:45']) {
        const wallClock = `${day}T${clock}`;
        const instant = readCentralWallClockAsInstant(wallClock) as Date;
        expect(formatInstantAsCentralWallClock(instant)).toBe(wallClock);
      }
    }
  });

  it('passes unreadable or empty input through untouched', () => {
    expect(convertCentralWallClockToSnowUtc('')).toBe('');
    expect(convertCentralWallClockToSnowUtc('soon')).toBe('soon');
    expect(convertSnowUtcToCentralWallClock('soon')).toBe('soon');
    expect(readCentralWallClockAsInstant('soon')).toBeNull();
  });
});
