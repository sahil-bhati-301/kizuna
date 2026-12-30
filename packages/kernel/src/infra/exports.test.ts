import { describe, expect, it } from 'vitest';
import * as db from './index.js';

// Runtime export list of the server-only `@kizuna/kernel/db` entry (types are erased).
const EXPECTED = [
  'MAINTENANCE_ROLE',
  'RETRY_POLICY',
  'appendToOutbox',
  'createDispatcher',
  'deadLetterQueueName',
  'defineHandler',
  'fromEnvelope',
  'getOrCreateEngineVersionSet',
  'queueName',
  'relayOnce',
  'runCommand',
  'toEnvelope',
  'withMaintenanceTx',
  'withUserTx',
];

describe('public surface of ./db', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(db).sort()).toEqual(EXPECTED);
  });
});
