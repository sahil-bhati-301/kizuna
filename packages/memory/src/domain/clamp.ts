const DAY_MS = 86_400_000;

/**
 * The client's answer time kept within what the server can trust (spec memory.md §7.5): never later
 * than `receivedAt`, nor more than 24 hours before the session started. Returns a new Date.
 */
export function clampOccurredAt(
  occurredAt: Date,
  bounds: { readonly receivedAt: Date; readonly sessionStartedAt: Date },
): Date {
  const earliest = bounds.sessionStartedAt.getTime() - DAY_MS;
  // The upper bound wins if the two ever cross: nothing is stored as answered after it arrived.
  return new Date(Math.min(Math.max(occurredAt.getTime(), earliest), bounds.receivedAt.getTime()));
}
