import 'fake-indexeddb/auto';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySession, SubmittedAnswer } from '../../shared/api';
import { meBody, problem, renderWithApi, routerMock } from '../../test-utils';
import { SignOutButton } from '../auth/sign-out-button';
import { createAnswerStore } from './answer-store';
import { dueItem, sessionWith, typedSpec } from './session-fixture';
import { SessionView } from './session-view';
import { StartSession } from './start-session';

// W11-3 AC 3 to 6 on the screen: each render has a store of its own, like a page after a reload.

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const ME = meBody().user.id;
const OTHER = '0193e000-0000-7000-8000-00000000000b';
const RIGHT: Record<string, string> = { x1: 'sun', x2: 'one', x3: 'person' };

/** Three due kanji on a server that counts what it saves. */
function makeServer() {
  const session = sessionWith(() => ['日', '一', '人'].map((kanji) => dueItem(typedSpec(kanji))), {
    startedAt: new Date(Date.now() - 60_000).toISOString(),
  });
  const saved = new Map<string, SubmittedAnswer>();
  const sent: string[] = [];
  const server = {
    session,
    saved,
    sent,
    signedIn: ME,
    /** Instead of saving. */
    answers: null as (() => Response | Promise<Response>) | null,
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith('/v1/me')) {
        const me = meBody({ onboarded: true });
        return Response.json({ ...me, user: { ...me.user, id: server.signedIn } });
      }
      if (pathname.endsWith('/answers')) {
        const { answers } = (await request.json()) as { answers: SubmittedAnswer[] };
        sent.push(...answers.map((a) => a.idempotencyKey));
        if (server.answers) return server.answers();
        for (const answer of answers) saved.set(answer.idempotencyKey, answer);
        return Response.json({
          answers: answers.map(({ idempotencyKey, exerciseId, response }) => ({
            ...{ status: 'recorded', idempotencyKey, exerciseId, accepted: [], stage: 'learning' },
            correct: response.kind === 'text' && response.text === RIGHT[exerciseId],
            reviewAt: '2099-01-02T08:00:00.000Z',
          })),
        });
      }
      if (pathname.endsWith('/complete'))
        return Response.json({
          completedAt: new Date().toISOString(),
          summary: {
            ...{ answers: saved.size, exercisesAnswered: 3, firstTryCorrect: 2, kanjiStarted: 0 },
            ...{ kanjiSkipped: 0, wordsStarted: 0, kanjiGraduated: 0, items: [] },
          },
        });
      if (pathname.endsWith(session.id)) {
        const progress: StudySession['progress'] = {};
        for (const { exerciseId } of saved.values())
          progress[exerciseId] = {
            answers: (progress[exerciseId]?.answers ?? 0) + 1,
            ...{ firstTryCorrect: false, correct: false },
          };
        return Response.json({ ...session, progress });
      }
      return problem(404);
    },
  };
  return server;
}
let server: ReturnType<typeof makeServer>;
const visit = (ui: React.ReactElement, userId = ME) =>
  renderWithApi(ui, { fetch: server.fetch, userId, store: createAnswerStore() });
const study = () => visit(<SessionView id={server.session.id} />);
const leave = cleanup;
const kanji = async () =>
  (await screen.findByRole('heading', { level: 1 })).querySelector('[lang="ja"]')?.textContent;
const reply = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.type(await screen.findByRole('textbox'), `${text}{Enter}`);
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
};
const offline = () => Promise.reject(new TypeError('offline'));

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.clearAllMocks();
  server = makeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a session after a reload', () => {
  it('goes on where it was, with the missed question still to come, and sends what was not saved', async () => {
    const user = userEvent.setup();
    study();
    await reply(user, 'moon');
    await waitFor(() => expect(server.saved.size).toBe(1));
    server.answers = offline;
    await reply(user, 'one');
    expect(await screen.findByText(/not saved yet.*close this page/)).toBeTruthy();
    leave();
    server.answers = null;

    study();
    expect(await kanji()).toBe('人');
    expect(screen.getByText('2 left')).toBeTruthy();
    await waitFor(() => expect(server.saved.size).toBe(2));
    await reply(user, 'person');
    expect(await kanji()).toBe('日');
    await reply(user, 'sun');
    expect(await screen.findByRole('heading', { name: 'Done for today' })).toBeTruthy();
    const answers = [...server.saved.values()];
    expect(answers.map((a) => [a.exerciseId, a.repeat])).toEqual([
      ['x1', false],
      ['x2', false],
      ['x3', false],
      ['x1', true],
    ]);
    // Finished: nothing is left on the device.
    const store = createAnswerStore();
    await waitFor(async () => expect(await store.answersOf(ME, server.session.id)).toEqual([]));
    expect(await store.openSession(ME, new Date())).toBeNull();
  });

  it('the summary waits for an answer that another tab could not send', async () => {
    const ids = ['x1', 'x2', 'x3'];
    const answerTo = (exerciseId: string): SubmittedAnswer => ({
      ...{ idempotencyKey: `k-${exerciseId}`, exerciseId, occurredAt: new Date().toISOString() },
      ...{ response: { kind: 'text', text: RIGHT[exerciseId]! }, attempt: 1, hints: 0 },
      latencyMs: 1,
    });
    const store = createAnswerStore();
    const show = (ui: React.ReactElement) => renderWithApi(ui, { fetch: server.fetch, store });
    // The page is open and has looked for unsaved answers; then the other tab gives some.
    const unsaved = vi.spyOn(store, 'unsaved');
    unsaved.mockResolvedValueOnce([]);
    for (const id of ids) await createAnswerStore().add(ME, server.session, answerTo(id));
    server.answers = offline;
    show(<SessionView id={server.session.id} />);
    expect(await screen.findByText('Saving your last answers…')).toBeTruthy();
    server.answers = null;
    await userEvent.click(await screen.findByRole('button', { name: 'Try now' }));
    expect(await screen.findByRole('heading', { name: 'Done for today' })).toBeTruthy();
    expect(server.saved.size).toBe(3);
  });

  it('without storage it says to leave the page open', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const user = userEvent.setup();
    server.answers = offline;
    study();
    await reply(user, 'sun');
    expect(await screen.findByText(/not saved yet.*leave this page open/)).toBeTruthy();
  });

  it('without storage it still says so after the learner signed in again on the same page', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const user = userEvent.setup();
    server.answers = offline;
    const store = createAnswerStore();
    const show = (ui: React.ReactElement) => renderWithApi(ui, { fetch: server.fetch, store });
    show(<SessionView id={server.session.id} />);
    await reply(user, 'sun');
    leave();
    show(<StartSession />);
    expect(await screen.findByText(/not saved yet.*leave this page open/)).toBeTruthy();
  });
});

describe('sending from any page', () => {
  const leftBehind = async () => {
    const user = userEvent.setup();
    server.answers = offline;
    study();
    await reply(user, 'sun');
    await screen.findByText(/not saved yet/);
    leave();
    server.sent.length = 0;
    return user;
  };

  it('when the app is opened', async () => {
    await leftBehind();
    server.answers = null;
    visit(<p>any page</p>);
    await waitFor(() => expect(server.saved.size).toBe(1));
  });

  it.each([
    ['the network is back', () => window.dispatchEvent(new Event('online'))],
    ['the page is shown or hidden', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('when %s', async (_name, happen) => {
    await leftBehind();
    visit(<p>any page</p>);
    await waitFor(() => expect(server.sent).toHaveLength(1));
    server.answers = null;
    happen();
    await waitFor(() => expect(server.saved.size).toBe(1), { timeout: 900 });
    expect(new Set(server.sent).size).toBe(1);
  });

  it('not by another learner, who sees nothing of it', async () => {
    await leftBehind();
    server.answers = null;
    server.signedIn = OTHER;
    visit(<StartSession />, OTHER);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.sent).toEqual([]);
    expect(screen.queryByRole('link', { name: 'Continue' })).toBeNull();
    leave();
    server.signedIn = ME;
    visit(<StartSession />);
    expect(await screen.findByRole('link', { name: 'Continue' })).toBeTruthy();
    await waitFor(() => expect(server.saved.size).toBe(1));
  });

  it('a 404 because somebody else signed in meanwhile keeps the answers and asks to sign in', async () => {
    await leftBehind();
    server.answers = () => problem(404);
    server.signedIn = OTHER;
    visit(<StartSession />);
    expect(await screen.findByText(/You are signed out/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/sign-in?next=%2Fhome',
    );
    expect(screen.queryByText(/could not be saved/)).toBeNull();
    expect(await createAnswerStore().unsaved(ME)).toHaveLength(1);
  });

  it('a real 404 drops them and says so once', async () => {
    const user = await leftBehind();
    server.answers = () => problem(404);
    visit(<StartSession />);
    expect(await screen.findByText(/One answer could not be saved/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByText(/could not be saved/)).toBeNull();
    leave();
    expect(await createAnswerStore().unsaved(ME)).toEqual([]);
  });
});

describe('Home and Study', () => {
  it('offer to continue with the number of questions left, or to start a new session', async () => {
    const user = userEvent.setup();
    study();
    await reply(user, 'sun');
    await waitFor(() => expect(server.saved.size).toBe(1));
    leave();
    visit(<StartSession />);
    const link = await screen.findByRole('link', { name: 'Continue' });
    expect(link.getAttribute('href')).toBe(`/study/${server.session.id}`);
    expect(screen.getByText('You have an unfinished session with 2 questions left.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start a new session' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start studying' })).toBeNull();
  });

  it('a new plan waits until the answers of the old session are saved', async () => {
    const user = userEvent.setup();
    const store = createAnswerStore();
    const order: string[] = [];
    let open: () => void = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    await store.add(ME, server.session, {
      ...{ idempotencyKey: 'k', exerciseId: 'x1', occurredAt: new Date().toISOString() },
      ...{ response: { kind: 'dont_know' }, attempt: 1, hints: 0, latencyMs: 1 },
    });
    renderWithApi(<StartSession />, {
      store,
      fetch: async (request) => {
        const isAnswers = request.url.endsWith('/answers');
        if (isAnswers) await opened;
        order.push(isAnswers ? 'answers' : 'start');
        return isAnswers
          ? server.fetch(request)
          : Response.json({ session: null, nextReviewAt: null });
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Start a new session' }));
    open();
    await screen.findByText(/nothing to study/);
    expect(order).toEqual(['answers', 'start']);
  });
});

it('signing out deletes the saved answers and keeps the unsaved ones', async () => {
  const user = userEvent.setup();
  study();
  await reply(user, 'sun');
  await waitFor(() => expect(server.saved.size).toBe(1));
  server.answers = offline;
  await reply(user, 'one');
  await screen.findByText(/not saved yet/);
  leave();
  visit(<SignOutButton />);
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/sign-in'));
  const kept = await createAnswerStore().answersOf(ME, server.session.id);
  expect(kept.map((k) => [k.answer.exerciseId, k.saved])).toEqual([['x2', false]]);
});
