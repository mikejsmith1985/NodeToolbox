// describeAge.ts — Turns "when a job was last touched" into plain words like "1 minute ago" or "3 hours ago".

const MINUTES_PER_HOUR = 60;
const MILLISECONDS_PER_MINUTE = 60_000;

function countUnit(count: number, unitName: string): string {
  return `${count} ${unitName}${count === 1 ? '' : 's'} ago`;
}

/** "1 minute ago", "5 minutes ago", "1 hour ago", "3 hours ago": proper singular and plural, never "minute(s)". */
export function describeAge(updatedAt: number, now: number = Date.now()): string {
  const minutesAgo = Math.max(0, Math.round((now - updatedAt) / MILLISECONDS_PER_MINUTE));
  if (minutesAgo < MINUTES_PER_HOUR) return countUnit(minutesAgo, 'minute');
  return countUnit(Math.round(minutesAgo / MINUTES_PER_HOUR), 'hour');
}
