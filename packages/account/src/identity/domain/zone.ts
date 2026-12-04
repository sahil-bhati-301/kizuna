// Time zone maths on Intl (W06-2). Pure: Intl reads the runtime's bundled tzdata, never a clock.
// Internally a calendar date is a day number (days since 1970-01-01) and an instant is epoch ms.

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** Epoch ms of a UTC calendar date and time. Unlike Date.UTC, years 0–99 are not shifted. */
export function utcMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  return d.getTime();
}

export function dayNumberOf(year: number, month: number, day: number): number {
  return Math.round(utcMs(year, month, day) / DAY_MS);
}

/** `YYYY-MM-DD` of a day number. */
export function formatDay(dayNumber: number): string {
  return new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);
}

/** Day number of a `YYYY-MM-DD` string, or undefined when it is not a real calendar date. */
export function parseDay(value: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m === null) return undefined;
  const n = dayNumberOf(Number(m[1]), Number(m[2]), Number(m[3]));
  return formatDay(n) === value ? n : undefined;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timezone, f);
  }
  return f;
}

/** True when Intl knows `timezone` (it also accepts offsets such as `+09:00`; callers filter). */
export function isKnownTimezone(timezone: string): boolean {
  try {
    formatter(timezone);
    return true;
  } catch {
    return false;
  }
}

/** Local wall-clock time at `ms`, encoded as if it were UTC (second resolution, ms kept). */
export function wallMs(ms: number, timezone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(timezone).formatToParts(ms)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const whole = utcMs(
    parts.year ?? NaN,
    parts.month ?? NaN,
    parts.day ?? NaN,
    parts.hour ?? NaN,
    parts.minute ?? NaN,
    parts.second ?? NaN,
  );
  return whole + (ms - Math.floor(ms / 1000) * 1000);
}

/** UTC offset in ms in force at `ms`. */
export function offsetMs(ms: number, timezone: string): number {
  return wallMs(ms, timezone) - ms;
}

// The day-start wall time W is reached at W - offset, and offsets lie within -12 h to +14 h, so
// the answer lies in [W - 14 h, W + 12 h]. Search one hour wider on each side.
const BEFORE = 15 * HOUR_MS;
const AFTER = 13 * HOUR_MS;

/** First instant in (lo, hi] whose offset differs from offset(lo); lo and hi are whole seconds. */
function firstChange(lo: number, hi: number, timezone: string): number {
  const base = offsetMs(lo, timezone);
  let a = lo / 1000;
  let b = hi / 1000;
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2);
    if (offsetMs(mid * 1000, timezone) === base) a = mid;
    else b = mid;
  }
  return b * 1000;
}

/**
 * First instant whose local wall-clock time is at or after `hour`:00 on `dayNumber` (Q2a): a
 * skipped hour moves the start later, a repeated hour uses its first occurrence.
 */
export function dayStart(dayNumber: number, hour: number, timezone: string): number {
  const target = dayNumber * DAY_MS + hour * HOUR_MS;
  const lo = target - BEFORE;
  const hi = target + AFTER;
  const first = offsetMs(lo, timezone);
  // Fast path: no offset change across the window, so the wall clock reads `target` exactly once.
  if (offsetMs(hi, timezone) === first && offsetMs(target - first, timezone) === first) {
    return target - first;
  }
  // Split the window into constant-offset pieces (hourly samples, then bisection).
  const changes: number[] = [];
  let prev = lo;
  for (let t = lo + HOUR_MS; t <= hi; t += HOUR_MS) {
    if (offsetMs(t, timezone) !== offsetMs(prev, timezone))
      changes.push(firstChange(prev, t, timezone));
    prev = t;
  }
  const edges = [lo, ...changes, hi + 1];
  let best = Infinity;
  for (let i = 0; i + 1 < edges.length; i++) {
    const from = edges[i] ?? NaN;
    const to = edges[i + 1] ?? NaN;
    const offset = offsetMs(from, timezone);
    // The piece starts at or after the target (a skipped wall time): its first instant counts.
    if (i > 0 && from + offset >= target) best = Math.min(best, from);
    const exact = target - offset;
    if (exact >= from && exact < to) best = Math.min(best, exact);
  }
  if (!Number.isFinite(best)) {
    throw new Error(`No start for day ${formatDay(dayNumber)} at ${hour}:00 in ${timezone}`);
  }
  return best;
}

/** Day number D of the single-zone learning day containing `ms`: dayStart(D) <= ms < dayStart(D + 1). */
export function dayContaining(ms: number, hour: number, timezone: string): number {
  const wall = wallMs(ms, timezone);
  let day = Math.floor(wall / DAY_MS);
  if (wall - day * DAY_MS < hour * HOUR_MS) day -= 1;
  // The wall clock can step back across the boundary (Q2a takes the first occurrence): adjust.
  while (ms < dayStart(day, hour, timezone)) day -= 1;
  while (ms >= dayStart(day + 1, hour, timezone)) day += 1;
  return day;
}
