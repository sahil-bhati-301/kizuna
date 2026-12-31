const DAY_MS = 86_400_000;
const dayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;

/** A review date in words, in the learner's own time zone: "tomorrow", "on Saturday, 3 January". */
export function whenBack(reviewAt: Date, now: Date): string {
  if (reviewAt <= now) return 'now';
  const days = dayNumber(reviewAt) - dayNumber(now);
  if (days === 0)
    return `today at ${reviewAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (days === 1) return 'tomorrow';
  const options = { weekday: 'long', day: 'numeric', month: 'long' } as const;
  const sameYear = reviewAt.getFullYear() === now.getFullYear() || days < 300;
  return `on ${reviewAt.toLocaleDateString('en-GB', sameYear ? options : { ...options, year: 'numeric' })}`;
}
