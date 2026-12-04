// W06-1 AC6 (isolation): every new repository method over a user-owned identity table is in
// `isolationRegistry`, so `isolation.test.ts` runs it through the cross-user harness.
// Expected: entries named `identity.user_settings.<method>` (at least the read and the create the
// sign-up path uses).
import { describe, expect, it } from 'vitest';
import { isolationRegistry } from './isolation.js';

describe('isolationRegistry covers identity (W06-1 AC6)', () => {
  it('registers the user_settings repository methods', () => {
    const names = isolationRegistry.map((e) => e.name);
    const identity = names.filter((n) => n.startsWith('identity.user_settings.'));
    expect(identity.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps entry names unique', () => {
    const names = isolationRegistry.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
