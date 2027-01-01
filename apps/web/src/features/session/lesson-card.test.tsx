import 'fake-indexeddb/auto';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problem, renderWithApi } from '../../test-utils';
import { LessonCard } from './lesson-card';

// W10-3: the card with the published files there, late, broken or missing.

const HASH = '0123456789abcdef';
const CARD = {
  kanji: '働',
  keyword: 'work',
  meanings: ['labour'],
  readings: [{ kind: 'on' as const, kana: 'ドウ', okurigana: null }],
  words: [{ text: '働く', reading: 'はたらく', gloss: 'to work' }],
};
const credit = (name: string) => ({
  name,
  license: 'CC BY-SA 3.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  url: null,
  attribution: `${name} by its makers`,
});
const part = (componentSlug: string, ord: number, depth = 1) => ({
  componentSlug,
  position: null,
  depth,
  ord,
});
const kanjiFile = (literal: string, keyword: string, components: unknown[] = []) =>
  JSON.stringify({
    kanji: { literal, grade: 4, radicalNumber: 9, meanings: [] },
    readings: [],
    components,
    keywords: [{ keyword }],
    exampleWords: [],
  });
const SVG =
  '<svg><g id="kvg:1"><g id="kvg:1-g1"><path d="M1,1"/><path d="M20,20"/></g><path d="M50,50"/></g></svg>';

let files: Record<string, string>;
let release: () => Promise<Response>;
let version = 0;
beforeEach(() => {
  vi.stubGlobal('matchMedia', undefined);
  // A version of its own, so that nothing kept by another test is used.
  const semver = `1.0.${++version}`;
  const path = (dir: string, hex: string, end: string) =>
    `${dir}/${hex}.${HASH.slice(0, 13)}${String(version).padStart(3, '0')}.${end}`;
  const [own, drawing, move] = [
    path('kanji', '50cd', 'json'),
    path('strokes', '50cd', 'svg'),
    path('kanji', '52d5', 'json'),
  ];
  files = {
    'web-index.json': JSON.stringify({
      format: 1,
      semver,
      kanji: { 働: { detail: own, strokes: drawing }, 動: { detail: move, strokes: null } },
      credits: [credit('KanjiVG'), credit('JMdict')],
    }),
    [own]: kanjiFile('働', 'work', [
      part('動', 2),
      part('亻', 1),
      part('重', 3, 2),
      part('kvg:1-g1', 4),
    ]),
    [drawing]: SVG,
    [move]: kanjiFile('動', 'move'),
  };
  release = async () => Response.json({ semver, indexUrl: 'http://files.test/web-index.json' });
  vi.stubGlobal('fetch', async (url: string) => {
    const text = files[new URL(url).pathname.slice(1)];
    return text === undefined ? new Response('', { status: 404 }) : new Response(text);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (over: Partial<Parameters<typeof LessonCard>[0]> = {}) => {
  const onContinue = vi.fn();
  renderWithApi(
    <LessonCard
      card={CARD}
      place={{ number: 3, position: 2, size: 6 }}
      again={false}
      onContinue={onContinue}
      {...over}
    />,
    { fetch: async (r) => (r.url.endsWith('/v1/content/release') ? release() : problem(404)) },
  );
  return onContinue;
};
const button = (name: string) => screen.findByRole('button', { name });
const strokesShown = () => document.querySelector('[data-strokes]')?.getAttribute('data-strokes');
const partTexts = async () =>
  within((await screen.findByRole('heading', { name: 'Parts' })).parentElement!)
    .getAllByRole('listitem')
    .map((li) => li.textContent);

describe('LessonCard', () => {
  it('shows the lesson, the kanji, its parts in order with the names of school kanji, and credits', async () => {
    show();
    expect(screen.getByText('Lesson 3, 2 of 6')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(screen.getByText('はたらく').getAttribute('lang')).toBe('ja');

    await screen.findByText('move');
    expect(await partTexts()).toEqual(['亻', '動move', '']);
    expect(screen.getByText('動').getAttribute('lang')).toBe('ja');
    expect(screen.getByRole('img', { name: /no character of its own/ })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'KanjiVG (CC BY-SA 3.0)' });
    expect(link.getAttribute('href')).toBe('https://creativecommons.org/licenses/by-sa/3.0/');
    expect(screen.getByRole('link', { name: /JMdict/ })).toBeTruthy();
    // The kanji stays in the heading for a screen reader, under the drawing.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('働work');
  });

  it('plays once, again, and step by step with the number of the stroke said', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await button('Show all'));
    expect(strokesShown()).toBe('3');
    await user.click(await button('Play again'));
    expect(strokesShown()).toBe('1');
    await user.click(await button('Next stroke'));
    expect(strokesShown()).toBe('2');
    expect(screen.getByText('Stroke 2 of 3')).toBeTruthy();
    expect([...document.querySelectorAll('svg text')].map((t) => t.textContent)).toEqual([
      '1',
      '2',
    ]);
  });

  it('moves on by itself until the last stroke', async () => {
    show();
    await button('Show all');
    vi.useFakeTimers();
    try {
      // The timer of the first stroke is a real one: start again with the fake clock.
      act(() => screen.getByRole('button', { name: 'Show all' }).click());
      act(() => screen.getByRole('button', { name: 'Play again' }).click());
      const seen = [strokesShown()];
      for (let i = 0; i < 3; i++) {
        act(() => void vi.advanceTimersByTime(720));
        seen.push(strokesShown());
      }
      expect(seen).toEqual(['1', '2', '3', '3']);
      expect(screen.getByRole('button', { name: 'Play again' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the finished kanji with stroke numbers when motion is reduced', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    show();
    await button('Play again');
    expect(strokesShown()).toBe('3');
    expect(document.querySelectorAll('svg text')).toHaveLength(3);
  });

  it('has no empty section for a kanji without parts, or whose only part is itself', async () => {
    const own = Object.keys(files).find((f) => f.startsWith('kanji/50cd'))!;
    files[own] = kanjiFile('働', 'work', [part('働', 1)]);
    show();
    await button('Next stroke');
    expect(screen.queryByRole('heading', { name: 'Parts' })).toBeNull();
  });

  it('leaves out the parts when one needs the drawing and there is none', async () => {
    const drawing = Object.keys(files).find((f) => f.startsWith('strokes/'))!;
    files[drawing] = '<svg><path d="M1';
    show();
    await screen.findByRole('link', { name: /KanjiVG/ });
    expect(screen.queryByRole('heading', { name: 'Parts' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next stroke' })).toBeNull();
  });

  it.each([
    ['slow', () => new Promise<Response>(() => {})],
    ['missing', async () => problem(503)],
  ])('is complete and lets the learner go on with %s files', async (_, answer) => {
    release = answer;
    const onContinue = show();
    await act(async () => {});
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      '働work',
      'Readings',
      'Words',
    ]);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue']);
    expect(screen.queryByText(/CC BY-SA/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it('says so when a kanji is taught again, without a lesson', async () => {
    show({ again: true, place: undefined });
    expect(screen.getByText('Let’s look at this again')).toBeTruthy();
    expect(screen.queryByText(/^Lesson/)).toBeNull();
    await act(async () => {});
  });
});
