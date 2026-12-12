// centralTime.ts — The one place that turns a planned date-time typed in Central time into ServiceNow's UTC, and back.

/** The one zone every planned change and task time is typed and shown in (owner decision: always US Central). */
export const CENTRAL_TIME_ZONE = 'America/Chicago';

/** The short label put next to every planned date-time the user types or picks. */
export const CENTRAL_TIME_LABEL = 'Central time';

// Accepts the form shape ("2026-07-02T14:00") and tolerates a space separator or seconds.
const WALL_CLOCK_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const MILLISECONDS_PER_MINUTE = 60_000;

const CENTRAL_PARTS_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: CENTRAL_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const pad = (value: number) => String(value).padStart(2, '0');

/** How far Central time is from UTC at an instant, in milliseconds (negative: Central is behind UTC). */
function readCentralOffsetMilliseconds(instantMilliseconds: number): number {
  const parts = CENTRAL_PARTS_FORMAT.formatToParts(new Date(instantMilliseconds));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const centralAsUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  // The instant is rounded down to the second so the comparison is exact.
  return centralAsUtc - Math.floor(instantMilliseconds / 1000) * 1000;
}

/**
 * Reads a Central wall-clock time ("2026-07-02T14:00") as the real instant it names, or null when it is not a date-time.
 * Daylight saving is handled by asking Intl for the offset in force on that day, so it never depends on the PC's own zone.
 */
export function readCentralWallClockAsInstant(wallClock: string): Date | null {
  const match = WALL_CLOCK_PATTERN.exec((wallClock || '').trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [match[1], match[2], match[3], match[4], match[5], match[6] ?? '0'].map(Number);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(wallAsUtc)) return null;
  // Two passes: the offset at the guess can differ from the offset at the answer only right at a clock change.
  const firstGuess = wallAsUtc - readCentralOffsetMilliseconds(wallAsUtc);
  const secondGuess = wallAsUtc - readCentralOffsetMilliseconds(firstGuess);
  return new Date(secondGuess);
}

/** An instant as the Central wall clock a date field holds ("2026-07-02T14:00"). */
export function formatInstantAsCentralWallClock(instant: Date): string {
  const centralAsUtc = new Date(instant.getTime() + readCentralOffsetMilliseconds(instant.getTime()));
  return `${centralAsUtc.getUTCFullYear()}-${pad(centralAsUtc.getUTCMonth() + 1)}-${pad(centralAsUtc.getUTCDate())}`
    + `T${pad(centralAsUtc.getUTCHours())}:${pad(centralAsUtc.getUTCMinutes())}`;
}

/** A Central wall clock as the "YYYY-MM-DD HH:MM:SS" UTC text ServiceNow stores; unreadable input passes through untouched. */
export function convertCentralWallClockToSnowUtc(wallClock: string): string {
  const instant = readCentralWallClockAsInstant(wallClock);
  if (!instant) return (wallClock || '').trim();
  return instant.toISOString().slice(0, 19).replace('T', ' ');
}

/** ServiceNow's stored UTC text ("2026-07-02 19:00:00") as the Central wall clock to show; unreadable input passes through. */
export function convertSnowUtcToCentralWallClock(snowUtc: string): string {
  const trimmed = (snowUtc || '').trim();
  const match = WALL_CLOCK_PATTERN.exec(trimmed);
  if (!match) return trimmed;
  const instant = new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}Z`);
  return Number.isNaN(instant.getTime()) ? trimmed : formatInstantAsCentralWallClock(instant);
}

/** Minutes between two Central wall clocks (end minus start); null when either is unreadable. */
export function measureCentralWindowMinutes(startWallClock: string, endWallClock: string): number | null {
  const start = readCentralWallClockAsInstant(startWallClock);
  const end = readCentralWallClockAsInstant(endWallClock);
  return start && end ? Math.round((end.getTime() - start.getTime()) / MILLISECONDS_PER_MINUTE) : null;
}
