import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiStatusError, type AnswerOutcome, type SubmittedAnswer } from '../../shared/api';
import { AnswerOutbox, answersSent, rememberOutbox } from './answer-outbox';

const answer = (key: string): SubmittedAnswer => ({
  idempotencyKey: key,
  exerciseId: 'x1',
  occurredAt: '2026-12-31T08:00:00.000Z',
  response: { kind: 'dont_know' },
  attempt: 1,
  hints: 0,
  latencyMs: 1,
});
const saved = ({ idempotencyKey, exerciseId }: SubmittedAnswer): AnswerOutcome => ({
  status: 'recorded',
  idempotencyKey,
  exerciseId,
  correct: true,
  accepted: [],
  stage: 'learning',
  reviewAt: '2027-01-01T08:00:00.000Z',
});
const keys = (send: ReturnType<typeof vi.fn>) =>
  send.mock.calls.map(([batch]) => (batch as SubmittedAnswer[]).map((a) => a.idempotencyKey));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('AnswerOutbox', () => {
  it('sends each answer at once, and what came meanwhile together after it', async () => {
    const send = vi.fn(async (batch: SubmittedAnswer[]) => batch.map(saved));
    const onOutcome = vi.fn();
    const outbox = new AnswerOutbox(send, onOutcome);
    outbox.add(answer('a'));
    outbox.add(answer('b'));
    outbox.add(answer('c'));
    await vi.advanceTimersByTimeAsync(0);
    expect(keys(send)).toEqual([['a'], ['b', 'c']]);
    expect(onOutcome).toHaveBeenCalledTimes(3);
    expect(outbox.getStatus()).toEqual({ pending: 0, failing: false, lost: 0 });
  });

  it('tries again with the same keys, waiting longer each time, until it works', async () => {
    const send = vi
      .fn(async (batch: SubmittedAnswer[]) => batch.map(saved))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new ApiStatusError(503));
    const outbox = new AnswerOutbox(send, () => {});
    outbox.add(answer('a'));
    await vi.advanceTimersByTimeAsync(0);
    expect(outbox.getStatus()).toEqual({ pending: 1, failing: true, lost: 0 });
    outbox.add(answer('b'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(keys(send)).toEqual([['a'], ['a', 'b'], ['a', 'b']]);
    expect(outbox.getStatus()).toEqual({ pending: 0, failing: false, lost: 0 });
  });

  it('retryNow does not wait', async () => {
    const send = vi
      .fn(async (batch: SubmittedAnswer[]) => batch.map(saved))
      .mockRejectedValueOnce(new TypeError('offline'));
    const outbox = new AnswerOutbox(send, () => {});
    outbox.add(answer('a'));
    await vi.advanceTimersByTimeAsync(0);
    outbox.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(outbox.getStatus().pending).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('someone coming back waits until the answers are saved', async () => {
    const send = vi
      .fn(async (batch: SubmittedAnswer[]) => batch.map(saved))
      .mockRejectedValueOnce(new TypeError('offline'));
    const outbox = new AnswerOutbox(send, () => {});
    rememberOutbox('s1', outbox);
    await answersSent('s1');
    await answersSent('unknown');
    outbox.add(answer('a'));
    const done = vi.fn();
    void answersSent('s1').then(done);
    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a refused batch does not take later answers with it', async () => {
    const send = vi
      .fn(async (batch: SubmittedAnswer[]) => batch.map(saved))
      .mockRejectedValueOnce(new ApiStatusError(400));
    const outbox = new AnswerOutbox(send, () => {});
    outbox.add(answer('a'));
    outbox.add(answer('b'));
    await vi.advanceTimersByTimeAsync(0);
    expect(keys(send)).toEqual([['a'], ['b']]);
    expect(outbox.getStatus()).toEqual({ pending: 0, failing: false, lost: 1 });
  });

  it('drops answers the server refuses for good', async () => {
    const send = vi.fn().mockRejectedValue(new ApiStatusError(410));
    const outbox = new AnswerOutbox(send, () => {});
    outbox.add(answer('a'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(outbox.getStatus()).toEqual({ pending: 0, failing: false, lost: 1 });
  });
});
