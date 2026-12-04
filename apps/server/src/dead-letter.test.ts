// W05-4 review: every job that lands in a dead-letter queue is logged at error with its event ID,
// whatever sent it there (last attempt threw, expired, worker died).
import { createMemoryLogger } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import { createDeadLetterWorker, DEAD_LETTER_SETTINGS } from './compose.js';

const envelope = (id: string) => ({
  id,
  type: 'TestPing',
  occurredAt: '2026-12-03T00:00:00.000Z',
  payload: { message: 'x' },
});

describe('dead-letter worker', () => {
  it('logs each dead-lettered job at error with eventId, consumer and queue names, and resolves', async () => {
    const { logger, entries } = createMemoryLogger();
    const work = createDeadLetterWorker(logger, {
      consumer: 'alpha',
      eventType: 'TestPing',
      queue: 'alpha.TestPing',
    });
    const ids = ['0190a000-0000-7000-8000-000000000011', '0190a000-0000-7000-8000-000000000012'];
    await expect(
      work(ids.map((id, i) => ({ id: `job-${i}`, data: envelope(id) }))),
    ).resolves.toBeUndefined();
    const errors = entries.filter((e) => e.level === 'error');
    expect(errors.map((e) => e.fields.eventId)).toEqual(ids);
    expect(errors[0]!.fields).toMatchObject({
      consumer: 'alpha',
      queue: 'alpha.TestPing',
      deadLetter: 'alpha.TestPing.dead',
      jobId: 'job-0',
    });
  });

  it('dead-letter queues never retry and keep completed jobs 30 days for replay', () => {
    expect(DEAD_LETTER_SETTINGS).toEqual({ retryLimit: 0, deleteAfterSeconds: 2_592_000 });
  });
});
