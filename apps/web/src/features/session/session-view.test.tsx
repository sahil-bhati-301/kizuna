import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySession, SubmittedAnswer } from '../../shared/api';
import { problem, renderWithApi, routerMock } from '../../test-utils';

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import {
  againKanji,
  againWord,
  dueItem,
  newKanji,
  newWord,
  readingSpec,
  sessionWith,
  typedSpec,
} from './session-fixture';
import { SessionView } from './session-view';
import { StartSession } from './start-session';

const SUMMARY = {
  answers: 2,
  exercisesAnswered: 2,
  firstTryCorrect: 1,
  kanjiStarted: 1,
  wordsStarted: 3,
  kanjiGraduated: 1,
  items: [
    { itemType: 'kanji', itemId: '日', facet: 'meaning', reviewAt: '2099-01-02T08:00:00.000Z' },
    { itemType: 'kanji', itemId: '一', facet: 'meaning', reviewAt: null },
  ],
};

/** A stand-in API; `answers` can be replaced to fail or to disagree. */
function api(session: StudySession) {
  const sent: SubmittedAnswer[] = [];
  const calls: string[] = [];
  const state = {
    sent,
    calls,
    answers: (batch: SubmittedAnswer[]): Response =>
      Response.json({
        answers: batch.map(({ idempotencyKey, exerciseId, response }) => ({
          status: 'recorded',
          idempotencyKey,
          exerciseId,
          correct:
            response.kind === 'choice'
              ? response.optionId === '日'
              : response.kind === 'text' && response.text === 'sun',
          accepted: ['sun'],
          stage: 'learning',
          reviewAt: '2099-01-02T08:00:00.000Z',
        })),
      }),
    fetch: async (request: Request): Promise<Response> => {
      const path = new URL(request.url).pathname.replace('/api/v1/sessions', '');
      calls.push(`${request.method} ${path.replace(session.id, ':id')}`);
      if (path.endsWith('/answers')) {
        const { answers } = (await request.json()) as { answers: SubmittedAnswer[] };
        sent.push(...answers);
        return state.answers(answers);
      }
      if (path.endsWith('/complete'))
        return Response.json({ completedAt: '2026-12-31T08:10:00.000Z', summary: SUMMARY });
      return Response.json(session);
    },
  };
  return state;
}
const open = (session: StudySession) => {
  const server = api(session);
  renderWithApi(<SessionView id={session.id} />, { fetch: server.fetch });
  return server;
};
const heading = () => screen.findByRole('heading', { level: 1 });
const announced = () =>
  screen
    .getAllByRole('status')
    .map((el) => el.textContent)
    .join(' ');

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe('SessionView', () => {
  it('runs a new kanji by keyboard alone: card, choice, typed, summary', async () => {
    const user = userEvent.setup();
    const server = open(sessionWith(() => [newKanji('日')]));
    const card = await heading();
    expect(card.textContent).toContain('sun');
    expect(document.activeElement).toBe(card);
    expect(screen.getByText('日').getAttribute('lang')).toBe('ja');
    expect(screen.getByText('にほん').getAttribute('lang')).toBe('ja');

    await user.keyboard(' ');
    expect(document.activeElement).toBe(await heading());
    await user.keyboard('2');
    expect(await screen.findByText('Right')).toBeTruthy();
    expect(announced()).toContain('Right.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));

    await user.keyboard(' ');
    const field = screen.getByRole('textbox', { name: 'Meaning' });
    expect(document.activeElement).toBe(field);
    await user.keyboard('{Enter}');
    expect(screen.getByText(/Type an answer, or/)).toBeTruthy();
    await user.keyboard('sun{Enter}');
    expect(await screen.findByText('Right')).toBeTruthy();
    await user.keyboard(' ');

    expect(await screen.findByRole('heading', { name: 'Done for today' })).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByText(/2 January 2099/)).toBeTruthy();
    expect(screen.queryByText('一')).toBeNull();
    // New words have a count of their own (W10-2).
    expect(screen.getByText(/new kanji/i).nextSibling?.textContent).toBe('1');
    expect(screen.getByText(/new words/i).nextSibling?.textContent).toBe('3');
    expect(server.calls).toEqual([
      'GET /:id',
      // The details of the kanji on the card; here there are none.
      'GET /api/v1/content/release',
      'POST /:id/answers',
      'POST /:id/answers',
      'POST /:id/complete',
    ]);
    expect(server.sent.map((a) => [a.exerciseId, a.response, a.attempt])).toEqual([
      ['x1', { kind: 'choice', optionId: '日' }, 1],
      ['x2', { kind: 'text', text: 'sun' }, 1],
    ]);
    expect(new Set(server.sent.map((a) => a.idempotencyKey)).size).toBe(2);
  });

  it('shows the card of a new word by keyboard, then the reading in its question', async () => {
    const user = userEvent.setup();
    open(sessionWith(() => newWord('word_meaning'), { order: ['x2', 'x1', 'x3'] }));
    const card = await heading();
    expect(document.activeElement).toBe(card);
    expect(card.textContent).toBe('生物せいぶつ');
    expect(screen.getByText('New word')).toBeTruthy();
    expect(screen.getByText('生物').getAttribute('lang')).toBe('ja');
    expect(screen.getByText('せいぶつ').getAttribute('lang')).toBe('ja');
    expect(screen.getByText('living thing, organism')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kanji' })).toBeTruthy();
    expect(screen.getByText('生').getAttribute('lang')).toBe('ja');
    expect(screen.getByText('thing')).toBeTruthy();

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));
    await user.keyboard('{Enter}');
    const question = await heading();
    expect(document.activeElement).toBe(question);
    expect(question.textContent).toContain('What does this word mean?');
    const reading = screen.getByText('せいぶつ');
    expect(question.contains(reading)).toBe(true);
    expect(reading.getAttribute('lang')).toBe('ja');
    expect(screen.queryByText('New word')).toBeNull();
  });

  it('a kanji and a word taught again: the usual cards, with a line that says so (W10-5)', async () => {
    const user = userEvent.setup();
    const again = /^Let['’]s look at this again$/;
    open(
      sessionWith(() => [againKanji('日'), ...againWord('context')], {
        order: ['x1', 'x3', 'x2', 'x4', 'x5'],
      }),
    );
    const kanji = await heading();
    expect(document.activeElement).toBe(kanji);
    expect(kanji.textContent).toBe('日sun');
    expect(screen.getByText(again)).toBeTruthy();
    expect(screen.queryByText('New kanji')).toBeNull();
    expect(screen.getByText('にほん')).toBeTruthy();

    await user.keyboard(' ');
    expect(screen.queryByText(again)).toBeNull();
    await user.keyboard('2');
    expect(await screen.findByText('Right')).toBeTruthy();
    await user.keyboard(' ');
    const word = await heading();
    expect(document.activeElement).toBe(word);
    expect(word.textContent).toBe('生物せいぶつ');
    expect(screen.getByText(again)).toBeTruthy();
    expect(screen.queryByText('New word')).toBeNull();
    expect(screen.getByText('living thing, organism')).toBeTruthy();
  });

  it('a new kanji is still called new (W10-5)', async () => {
    open(sessionWith(() => [newKanji('日')]));
    await heading();
    expect(screen.getByText('New kanji')).toBeTruthy();
    expect(screen.queryByText(/look at this again/)).toBeNull();
  });

  it('after a miss shows the answer, says it returns, and asks again', async () => {
    const user = userEvent.setup();
    const server = open(sessionWith(() => [dueItem(typedSpec('日', ['sun', 'day']))]));
    await user.type(await screen.findByRole('textbox'), 'moon{Enter}');
    expect(await screen.findByText('Not quite')).toBeTruthy();
    expect(screen.getByText('Also right: day')).toBeTruthy();
    expect(screen.getByText('You answered: moon')).toBeTruthy();
    expect(screen.getByText(/comes back later/)).toBeTruthy();
    expect(announced()).toContain('The answer is sun.');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: /don’t know/ }));
    expect(await screen.findByText('Not quite')).toBeTruthy();
    expect(screen.queryByText(/comes back later/)).toBeNull();
    // The second answer says that it is a repeat (W09-5).
    await waitFor(() => expect(server.sent.map((a) => a.repeat)).toEqual([false, true]));
  });

  it('explains another valid reading, in Japanese type', async () => {
    const user = userEvent.setup();
    open(sessionWith(() => [dueItem(readingSpec)]));
    expect((await heading()).textContent).toContain('meaning “tomorrow”');
    await user.type(screen.getByRole('textbox'), 'myounichi{Enter}');
    expect(await screen.findByText(/a real reading, but not the one/)).toBeTruthy();
    expect(screen.getByText('あした').getAttribute('lang')).toBe('ja');
  });

  it("shows the server's grade when it differs", async () => {
    const user = userEvent.setup();
    const server = open(sessionWith(() => [dueItem(typedSpec('日'))]));
    server.answers = (batch) =>
      Response.json({
        answers: batch.map(({ idempotencyKey, exerciseId }) => ({
          status: 'recorded',
          idempotencyKey,
          exerciseId,
          correct: false,
          accepted: ['sun'],
          stage: 'learning',
          reviewAt: '2099-01-02T08:00:00.000Z',
        })),
      });
    await user.type(await screen.findByRole('textbox'), 'sun{Enter}');
    expect(await screen.findByText('Not quite')).toBeTruthy();
  });

  it('while saving fails it says so and holds the summary back', async () => {
    const user = userEvent.setup();
    const server = open(sessionWith(() => [dueItem(typedSpec('日'))]));
    const works = server.answers;
    server.answers = () => problem(503);
    await user.type(await screen.findByRole('textbox'), 'sun{Enter}');
    expect(await screen.findByText(/not saved yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Saving your last answers…')).toBeTruthy();
    expect(server.calls).not.toContain('POST /:id/complete');
    server.answers = works;
    await user.click(screen.getByRole('button', { name: 'Try now' }));
    expect(await screen.findByRole('heading', { name: 'Done for today' })).toBeTruthy();
    expect(screen.queryByText(/not saved yet/)).toBeNull();
    expect(new Set(server.sent.map((a) => a.idempotencyKey)).size).toBe(1);
  });

  it('410 drops the answer with a message', async () => {
    const user = userEvent.setup();
    const server = open(sessionWith(() => [dueItem(typedSpec('日'))]));
    server.answers = () => problem(410);
    await user.type(await screen.findByRole('textbox'), 'sun{Enter}');
    expect(await screen.findByText(/One answer could not be saved/)).toBeTruthy();
  });

  it('an expired or unknown session points back to Home', async () => {
    open(sessionWith(() => [], { status: 'expired' }));
    expect(await screen.findByText(/more than a week old/)).toBeTruthy();
    cleanup();
    renderWithApi(<SessionView id="x" />, { fetch: async () => problem(404) });
    expect(await screen.findByText(/could not find this session/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toBeTruthy();
  });
});

describe('StartSession', () => {
  const button = () => screen.getByRole('button', { name: /Start studying|Preparing/ });

  it('a double click starts one session and opens it', async () => {
    const user = userEvent.setup();
    const session = sessionWith(() => [newKanji('日')]);
    const fetch = vi.fn<(request: Request) => Promise<Response>>(async () =>
      Response.json({ session, nextReviewAt: null }),
    );
    renderWithApi(<StartSession />, { fetch });
    await user.dblClick(button());
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith(`/study/${session.id}`));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('after a failure it tries again with the same key', async () => {
    const user = userEvent.setup();
    const fetch = vi.fn<(request: Request) => Promise<Response>>(async () => problem(503));
    renderWithApi(<StartSession />, { fetch });
    await user.click(button());
    expect(await screen.findByText(/could not start/)).toBeTruthy();
    await user.click(button());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [first, second] = fetch.mock.calls.map(([r]) => r.headers.get('idempotency-key'));
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
  });

  it('with nothing to study it says when the next review is', async () => {
    const user = userEvent.setup();
    const nextReviewAt = '2099-01-02T08:00:00.000Z';
    renderWithApi(<StartSession />, {
      fetch: async () => Response.json({ session: null, nextReviewAt }),
    });
    await user.click(button());
    expect(await screen.findByText(/nothing to study right now.*2 January 2099/)).toBeTruthy();
    expect(routerMock.push).not.toHaveBeenCalled();
  });
});
