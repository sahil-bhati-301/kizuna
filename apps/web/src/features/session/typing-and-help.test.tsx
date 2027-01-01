import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { grade } from '@kizuna/drills/grading';
import { createRequire } from 'node:module';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudySession, SubmittedAnswer } from '../../shared/api';
import { renderWithApi, routerMock } from '../../test-utils';

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { TYPING } from './help-sheet';
import { KanaField } from './kana-field';
import {
  againKanji,
  choiceSpec,
  dueItem,
  newKanji,
  newWord,
  readingSpec,
  sessionWith,
  typedSpec,
} from './session-fixture';
import { SessionView } from './session-view';
import type { SessionItem } from './session-machine';

afterEach(cleanup);

/** Opens a session; the server agrees with the browser, as it only repeats what it is told. */
function open(session: StudySession, verdict?: () => Promise<boolean>) {
  const sent: SubmittedAnswer[] = [];
  const fetch = async (request: Request): Promise<Response> => {
    if (!request.url.endsWith('/answers')) return Response.json(session);
    const { answers } = (await request.json()) as { answers: SubmittedAnswer[] };
    sent.push(...answers);
    if (!verdict) return new Promise(() => {});
    const correct = await verdict();
    return Response.json({
      answers: answers.map(({ idempotencyKey, exerciseId }) => ({
        ...{ status: 'recorded', idempotencyKey, exerciseId, correct, accepted: [] },
        ...{ stage: 'learning', reviewAt: '2099-01-02T08:00:00.000Z' },
      })),
    });
  };
  renderWithApi(<SessionView id={session.id} />, { fetch });
  return sent;
}
const reading = () => sessionWith(() => [dueItem(readingSpec)]);
const field = () => screen.getByRole<HTMLInputElement>('textbox');
const caret = () => [field().selectionStart, field().selectionEnd];
const isRight = () => screen.findByText('Right');

describe('the reading field (W11-2)', () => {
  const Field = ({ start = '' }: { start?: string }) => {
    const [text, setText] = useState(start);
    return <KanaField value={text} onText={setText} />;
  };
  /** Types key by key and gives the field after each key. */
  async function typed(text: string, { start = '', at = 0 } = {}) {
    const user = userEvent.setup();
    render(<Field start={start} />);
    field().focus();
    field().setSelectionRange(at, at);
    const steps: string[] = [];
    for (const key of text) {
      await user.keyboard(key);
      steps.push(field().value);
    }
    return steps;
  }

  it('shows kana as soon as they are certain', async () => {
    expect(await typed('kyounna')).toEqual([
      'k',
      'ky',
      'きょ',
      'きょう',
      'きょうn',
      'きょうnn',
      'きょうんな',
    ]);
    cleanup();
    expect((await typed('kitte')).at(-1)).toBe('きって');
    cleanup();
    expect((await typed('shinbun')).at(-1)).toBe('しんぶn');
  });

  it('typing in the middle keeps the cursor there and the rest as it is', async () => {
    expect(await typed('na', { start: 'おか', at: 1 })).toEqual(['おnか', 'おなか']);
    expect(caret()).toEqual([2, 2]);
    await userEvent.setup().keyboard('kya');
    expect(field().value).toBe('おなきゃか');
    expect(caret()).toEqual([4, 4]);
  });

  it('a space adds nothing and does not move the cursor', async () => {
    expect(await typed(' ', { start: 'あした', at: 1 })).toEqual(['あした']);
    expect(caret()).toEqual([1, 1]);
  });

  it('deleting changes nothing else', async () => {
    const user = userEvent.setup();
    render(<Field start="kあnい" />);
    field().focus();
    field().setSelectionRange(2, 2);
    await user.keyboard('{Backspace}');
    expect(field().value).toBe('knい');
    expect(caret()).toEqual([1, 1]);
    await user.keyboard('{Delete}');
    expect(field().value).toBe('kい');
  });

  it('pasting turns romaji into kana too, and keeps katakana in front', async () => {
    const user = userEvent.setup();
    render(<Field start="カ" />);
    field().focus();
    field().setSelectionRange(1, 1);
    await user.paste('ashi ta');
    expect(field().value).toBe('カあした');
  });

  it('undo and redo go through the steps, with the cursor where it was', async () => {
    const user = userEvent.setup();
    expect(await typed('kana')).toEqual(['k', 'か', 'かn', 'かな']);
    field().setSelectionRange(1, 1);
    await user.keyboard('i{Control>}z{/Control}');
    expect(field().value).toBe('かな');
    await user.keyboard('{Control>}zz{/Control}');
    expect(field().value).toBe('か');
    expect(caret()).toEqual([1, 1]);
    await user.keyboard('{Control>}{Shift>}z{/Shift}y{/Control}');
    expect(field().value).toBe('かな');
    expect(caret()).toEqual([2, 2]);
    await user.keyboard('{Control>}zzzzzzzz{/Control}');
    expect(field().value).toBe('');
    // A new letter after an undo starts from there.
    await user.keyboard('su{Control>}y{/Control}');
    expect(field().value).toBe('す');
  });

  it('every example of the help gives what it says', () => {
    for (const { romaji, example } of TYPING)
      expect(
        grade({ kind: 'reading', accept: [example] }, { kind: 'text', text: romaji }).result,
      ).toBe('correct');
  });
});

describe('keyboards that compose (W11-2)', () => {
  /** One step of a composition, as a browser sends it. */
  const compose = (value: string) => {
    const input = field();
    const event = createEvent.input(input, {
      target: { value },
      inputType: 'insertCompositionText',
      isComposing: true,
    });
    fireEvent(input, event);
  };

  it('leaves the text alone, and the Enter that ends it does not answer', async () => {
    const sent = open(reading());
    await screen.findByRole('textbox');
    fireEvent.compositionStart(field());
    for (const text of ['a', 'あ', 'あs', 'あした', 'アシタ', '明日', 'あした']) {
      compose(text);
      expect(field().value).toBe(text);
    }
    expect(fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })).toBe(false);
    // Safari ends the composition before the key arrives.
    fireEvent.compositionEnd(field());
    expect(fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 })).toBe(false);
    expect(field().value).toBe('あした');
    expect(sent).toHaveLength(0);
    await userEvent.setup().keyboard('{Enter}');
    expect(await isRight()).toBeTruthy();
    expect(sent[0]!.response).toEqual({ kind: 'text', text: 'あした' });
  });

  it('Latin letters composed on a phone are marked right on "Check"', async () => {
    const sent = open(reading());
    await screen.findByRole('textbox');
    fireEvent.compositionStart(field());
    for (const text of ['a', 'as', 'ash', 'ashi', 'ashit', 'ashita']) {
      compose(text);
      expect(field().value).toBe(text);
    }
    await userEvent.setup().click(screen.getByRole('button', { name: 'Check' }));
    expect(await isRight()).toBeTruthy();
    expect(sent[0]!.response).toEqual({ kind: 'text', text: 'ashita' });
  });
});

it('the meaning field never changes what is typed', async () => {
  const user = userEvent.setup();
  open(sessionWith(() => [dueItem(typedSpec('日'))]));
  await user.type(await screen.findByRole('textbox'), 'the ka? ');
  expect(field().value).toBe('the ka? ');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a wrong reading is shown in kana to its last letter', async () => {
  const user = userEvent.setup();
  open(reading());
  await user.type(await screen.findByRole('textbox'), 'hon{Enter}');
  expect((await screen.findByText('ほん')).getAttribute('lang')).toBe('ja');
});

describe('the help sheet (W11-2)', () => {
  const sheet = () => screen.queryByRole('dialog', { name: 'Help' });

  it('opens with ?, keeps the focus, lets no key answer, and gives the focus back', async () => {
    const user = userEvent.setup();
    const sent = open(sessionWith(() => [dueItem(choiceSpec('日'))]));
    const question = await screen.findByRole('heading', { level: 1 });
    expect(document.activeElement).toBe(question);
    await user.keyboard('?');
    expect(sheet()).toBeTruthy();
    for (let i = 0; i < 3; i++) {
      expect(sheet()!.contains(document.activeElement)).toBe(true);
      await user.tab();
    }
    await user.keyboard('2');
    expect(sent).toHaveLength(0);
    await user.keyboard('{Escape}');
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(question);
    await user.keyboard('2');
    expect(await isRight()).toBeTruthy();

    // Behind it the space bar does not continue either.
    await user.keyboard('?');
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: ' ' });
    await user.keyboard('{Escape}');
    expect(screen.getByText('Right')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));
  });

  it('opens with the button and closes with its own; in a text field ? is a character', async () => {
    const user = userEvent.setup();
    open(reading());
    await user.type(await screen.findByRole('textbox'), 'ashi?');
    expect(field().value).toBe('あし?');
    expect(sheet()).toBeNull();
    const button = screen.getByRole('button', { name: 'Help' });
    await user.click(button);
    expect(sheet()).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(field().value).toBe('あし?');
  });

  it('if the screen has changed behind it, the focus goes to what is there now', async () => {
    const user = userEvent.setup();
    let decide: (correct: boolean) => void = () => {};
    const sent = open(reading(), () => new Promise((resolve) => (decide = resolve)));
    await user.type(await screen.findByRole('textbox'), 'myounichi{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    // From the field by key is not possible, so the focus is elsewhere in the question.
    const dontKnow = screen.getByRole('button', { name: /don’t know/ });
    dontKnow.focus();
    await user.keyboard('?');
    decide(true);
    await waitFor(() => expect(dontKnow.isConnected).toBe(false));
    expect(sheet()!.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));
  });

  it('has no accessibility problems', async () => {
    const fromHere = createRequire(`${process.cwd()}/package.json`);
    const axe = createRequire(fromHere.resolve('@axe-core/playwright'))('axe-core') as {
      run: (root: Element, options: object) => Promise<{ violations: { id: string }[] }>;
    };
    open(reading());
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Help' }));
    const { violations } = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});

describe('"Why this?" (W11-2)', () => {
  const due = (over: Partial<SessionItem>) => () => [{ ...dueItem(typedSpec('日')), ...over }];
  const why = () => screen.getByRole('button', { name: 'Why this?' });
  const dontKnow = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole('button', { name: /don’t know/ }));
  const PRACTICE = /does not change when you see it next/;

  it.each([
    ['DUE', due({}), /time to review/],
    ['OVERDUE', due({ reason: 'OVERDUE' }), /waiting for a few days/],
    ['NEW', () => [{ ...newKanji('日'), lessonCard: null }], /kanji is new/],
    ['CONTEXT_UNLOCK', () => [{ ...newWord()[0], wordCard: undefined }], /word is new/],
    ['RETEACH', () => [{ ...againKanji('日'), lessonCard: null }], /several days in a row/],
  ] as [string, () => SessionItem[], RegExp][])('%s', async (_reason, items, sentence) => {
    const user = userEvent.setup();
    open(sessionWith(items));
    await dontKnow(user);
    expect(why().getAttribute('aria-expanded')).toBe('false');
    const text = screen.getByText(sentence);
    expect(text.hidden).toBe(true);
    why().focus();
    // The space bar works the button and does not continue.
    await user.keyboard(' ');
    expect(why().getAttribute('aria-expanded')).toBe('true');
    expect(text.hidden).toBe(false);
    expect(screen.queryByText(PRACTICE)).toBeNull();
    await user.click(why());
    expect(text.hidden).toBe(true);
  });

  it.each([
    [true, 'says that it is only practice'],
    [false, 'says nothing about practice, because it counts'],
  ])('a repeat, graduated %s: %s', async (graduated) => {
    const user = userEvent.setup();
    open(sessionWith(due({ graduated })));
    await dontKnow(user);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await dontKnow(user);
    expect(screen.getByText(/missed this earlier in this session/)).toBeTruthy();
    expect(screen.queryByText(PRACTICE) !== null).toBe(graduated);
  });
});

it('every Japanese text is marked as Japanese, from the question to the help (W11-2)', async () => {
  const user = userEvent.setup();
  const unmarked = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    while (walker.nextNode()) {
      const { parentElement, textContent } = walker.currentNode;
      if (/[\p{scx=Hira}\p{scx=Kana}\p{scx=Han}]/u.test(textContent!))
        if (parentElement!.closest('[lang]')?.getAttribute('lang') !== 'ja')
          found.push(textContent!);
    }
    return found;
  };
  open(
    sessionWith(() => [...newWord(), dueItem(readingSpec)], { order: ['x1', 'x4', 'x2', 'x3'] }),
  );
  await screen.findByText('New word');
  expect(unmarked()).toEqual([]);
  await user.keyboard(' ');
  expect(unmarked()).toEqual([]);
  await user.type(field(), 'nama{Enter}');
  expect(await screen.findByText('なま')).toBeTruthy();
  expect(unmarked()).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(field(), 'myounichi{Enter}');
  expect(screen.getAllByText('みょうにち').length).toBeGreaterThan(0);
  expect(unmarked()).toEqual([]);
  await user.type(field(), 'ashit');
  expect(field().lang).toBe('ja');
  await user.click(screen.getByRole('button', { name: 'Help' }));
  expect(screen.getByText('きって')).toBeTruthy();
  expect(unmarked()).toEqual([]);
});
