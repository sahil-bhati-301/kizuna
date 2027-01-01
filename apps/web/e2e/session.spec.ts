import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { toRomaji } from 'wanakana';
import { seriousIssues, signUp } from './helpers';

// W08-5: the whole path of a learner, in a real browser against the real server and database.

const { tables } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'fixture/release.json'), 'utf8'),
) as {
  tables: {
    item_keyword: { itemId: string; keyword: string }[];
    word: { headword: string; kana: string; senses: { glosses: { text: string }[] }[] }[];
  };
};
const keywordOf = new Map(tables.item_keyword.map((k) => [k.itemId, k.keyword]));
const wordOf = new Map(tables.word.map((w) => [w.headword, w]));

/** The default limit of new kanji a day; all fit in 5 minutes. */
const NEW_PER_DAY = 5;

let db: pg.Pool;
test.beforeAll(() => {
  // As the owner: the tests look at every learner's rows.
  db = new pg.Pool({ connectionString: process.env.E2E_DATABASE_URL });
});
test.afterAll(() => db.end());

const userId = async (email: string): Promise<string> =>
  (await db.query<{ id: string }>(`SELECT id FROM identity."user" WHERE email = $1`, [email]))
    .rows[0]!.id;
const rows = async (sql: string, id: string) => (await db.query(sql, [id])).rows;
const reviewsOf = (id: string) =>
  rows(
    `SELECT t.item_id, e.correct, e.counts_for_scheduling, e.exercise_type
       FROM memory.review_event e JOIN memory.memory_trace t ON t.id = e.trace_id
      WHERE e.user_id = $1 ORDER BY e.id`,
    id,
  );

/** Moves the learner to a time zone where it is about noon, so no learning day ends mid-test. */
async function atNoon(id: string): Promise<void> {
  const west = new Date().getUTCHours() - 12; // Etc/GMT+3 is three hours west of UTC.
  await db.query(`UPDATE identity.user_profile SET timezone = $2 WHERE id = $1`, [
    id,
    `Etc/GMT${west < 0 ? '' : '+'}${west}`,
  ]);
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const resume = (page: Page) => page.getByRole('button', { name: 'Continue' }).click();
type Shown = {
  kind: 'card' | 'choice' | 'typed' | 'done';
  about: 'kanji' | 'word';
  /** The kanji or word itself. */
  kanji: string;
  /** The right answer. */
  keyword: string;
  isReading: boolean;
};

/** What the session shows now, apart from feedback. */
async function shown(page: Page): Promise<Shown> {
  await expect(
    page.getByText(
      /^(New (kanji|word)|What does this (kanji|word) mean\?|How do you read this word\?|Done for today)$/,
    ),
  ).toBeVisible();
  if (await page.getByText('Done for today').isVisible())
    return { kind: 'done', about: 'kanji', kanji: '', keyword: '', isReading: false };
  const kanji = await heading(page).locator('[lang="ja"]').first().innerText();
  const isCard = await page.getByText(/^New (kanji|word)$/).isVisible();
  const isWord = await page.getByText(/^(New word|.* this word.*\?)$/).isVisible();
  const isReading = await page.getByText('How do you read this word?').isVisible();
  const isTyped = await page.getByRole('textbox').isVisible();
  const word = wordOf.get(kanji);
  return {
    kind: isCard ? 'card' : isTyped ? 'typed' : 'choice',
    about: isWord ? 'word' : 'kanji',
    kanji,
    isReading,
    keyword: isWord
      ? isReading
        ? word!.kana
        : word!.senses[0]!.glosses[0]!.text
      : keywordOf.get(kanji)!,
  };
}

const options = (page: Page) => page.getByRole('listitem').getByRole('button');
const choose = (page: Page, text: string) =>
  options(page)
    .filter({ hasText: new RegExp(`^\\d?\\s*${text.replace(/[^\w\s]/g, '\\$&')}$`) })
    .click();
async function type(page: Page, text: string) {
  await page.getByLabel(/^(Meaning|Reading, in kana or romaji)$/).fill(text);
  await page.getByRole('button', { name: 'Check' }).click();
}
const verdict = (page: Page, text: 'Right' | 'Not quite') =>
  expect(page.getByText(text, { exact: true })).toBeVisible();

/** Answers what is shown right, or goes past a card, and stands before the next step. */
async function passStep(page: Page, step: Shown): Promise<void> {
  if (step.kind === 'choice') await choose(page, step.keyword);
  if (step.kind === 'typed') await type(page, step.keyword);
  if (step.kind !== 'card') await verdict(page, 'Right');
  await resume(page);
}
/** As `passStep`, without the mouse. Readings are typed as romaji, key by key. */
async function passByKeyboard(page: Page, step: Shown): Promise<void> {
  if (step.kind === 'choice') {
    const texts = await options(page).allInnerTexts();
    const place = texts.findIndex((t) => t.replace(/^\d\s*/, '') === step.keyword);
    await page.keyboard.press(String(place + 1));
  }
  if (step.kind === 'typed') {
    await expect(page.getByRole('textbox')).toBeFocused();
    await page.keyboard.type(step.isReading ? toRomaji(step.keyword) : step.keyword);
    if (step.isReading)
      // An n at the end waits for "Check".
      await expect(page.getByRole('textbox')).toHaveValue(step.keyword.replace(/ん$/, 'n'));
    await page.keyboard.press('Enter');
  }
  if (step.kind !== 'card') await verdict(page, 'Right');
  await page.keyboard.press('Space');
}
/** Help by key, and "Why this?" after the answer: also without the mouse. */
async function askForHelp(page: Page): Promise<void> {
  const help = page.getByRole('dialog', { name: 'Help' });
  await page.keyboard.press('?');
  await expect(help).toBeVisible();
  expect(await seriousIssues(page)).toEqual([]);
  await page.keyboard.press('Space');
  await expect(help).toBeHidden();
}
async function askWhy(page: Page, sentence: RegExp): Promise<void> {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByText(sentence)).toBeVisible();
  expect(await seriousIssues(page)).toEqual([]);
}
async function finish(page: Page): Promise<Shown[]> {
  const steps: Shown[] = [];
  for (;;) {
    const step = await shown(page);
    if (step.kind === 'done') return steps;
    steps.push(step);
    await passStep(page, step);
  }
}
const start = (page: Page) => page.getByRole('button', { name: 'Start studying' }).click();
const fact = (page: Page, label: string) =>
  page.locator('dl > div').filter({ hasText: label }).locator('dd');

test('sign in, learn new kanji, and get them back when they are due', async ({ page }) => {
  const email = 'path@example.test';
  await signUp(page, email);
  const id = await userId(email);
  await atNoon(id);
  await start(page);
  await expect(page).toHaveURL(/\/study\/[0-9a-f-]{36}$/);
  await expect(page.getByText('New kanji', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Readings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Words' })).toBeVisible();
  // W10-3: the strokes and the credits come from the published files.
  await expect(page.getByText(/^Lesson 1, 1 of \d$/)).toBeVisible();
  await page.getByRole('button', { name: 'Next stroke' }).click();
  await expect(page.getByText(/^Stroke \d of \d+$/)).toBeAttached();
  await expect(page.getByRole('link', { name: /^KanjiVG/ })).toHaveAttribute(
    'href',
    /creativecommons\.org/,
  );
  expect(await seriousIssues(page)).toEqual([]);

  const steps = await finish(page);
  const kanji = [...new Set(steps.map((s) => s.kanji))];
  expect(kanji).toHaveLength(NEW_PER_DAY);
  // Every card with its choice, then every typed question: as far apart as five kanji allow (W09-2).
  expect(steps.map((s) => [s.kanji, s.kind])).toEqual([
    ...kanji.flatMap((k) => ['card', 'choice'].map((kind) => [k, kind])),
    ...kanji.map((k) => [k, 'typed']),
  ]);
  await expect(fact(page, 'Answers')).toHaveText('10');
  await expect(fact(page, 'Right first time')).toHaveText('10 of 10');
  await expect(fact(page, 'New kanji started')).toHaveText('5');
  expect(await seriousIssues(page)).toEqual([]);

  const traces = await rows(
    `SELECT item_id, facet, state, reps FROM memory.memory_trace WHERE user_id = $1 ORDER BY id`,
    id,
  );
  expect(traces.map((t) => t.item_id).sort()).toEqual([...kanji].sort());
  for (const t of traces) expect(t).toMatchObject({ facet: 'meaning', state: 'review', reps: 1 });
  expect(await reviewsOf(id)).toEqual(
    [false, true].flatMap((counts) =>
      kanji.map((k) => ({
        item_id: k,
        correct: true,
        counts_for_scheduling: counts,
        exercise_type: 'E1',
      })),
    ),
  );
  const completed = await rows(
    `SELECT payload->'payload'->>'answers' AS answers FROM kernel.outbox
      WHERE payload->>'type' = 'SessionCompleted' AND payload->'payload'->>'userId' = $1`,
    id,
  );
  expect(completed).toEqual([{ answers: '10' }]);

  // Right after: nothing is due and today's new kanji are used up.
  await page.getByRole('link', { name: 'Back to Home' }).click();
  await start(page);
  await expect(page.getByText(/nothing to study right now\. Your next review is/)).toBeVisible();

  // Thirty days later, as far as these traces know.
  await db.query(
    `UPDATE memory.memory_trace
        SET last_review_at = last_review_at - interval '30 days', due_at = due_at - interval '30 days'
      WHERE user_id = $1`,
    [id],
  );
  await start(page);
  // One is missed. The answer decides its schedule; the repeat at the end is only practice (W09-5).
  const missed = await shown(page);
  expect(missed.kind).toBe('typed');
  await type(page, 'nonsense');
  await verdict(page, 'Not quite');
  await resume(page);
  const again = await finish(page);
  expect(again.at(-1)!.kanji).toBe(missed.kanji);
  expect(again.map((s) => s.kind)).toEqual(Array(NEW_PER_DAY).fill('typed'));
  expect(again.map((s) => s.kanji).sort()).toEqual([...kanji].sort());
  const ofMissed = (await reviewsOf(id)).filter((r) => r.item_id === missed.kanji);
  expect(ofMissed.slice(-2).map((r) => [r.correct, r.counts_for_scheduling])).toEqual([
    [false, true],
    [true, false],
  ]);
});

test('a wrong choice and a wrong typed answer come back later', async ({ page }) => {
  const email = 'miss@example.test';
  await signUp(page, email);
  await start(page);
  await passStep(page, await shown(page));
  const missed = await shown(page);
  expect(missed.kind).toBe('choice');
  const texts = await options(page).allInnerTexts();
  const wrong = texts.map((t) => t.replace(/^\d\s*/, '')).find((t) => t !== missed.keyword)!;
  await choose(page, wrong);
  await verdict(page, 'Not quite');
  await expect(page.getByText(`You answered: ${wrong}`)).toBeVisible();
  await askWhy(page, /This kanji is new/);
  await resume(page);

  // The four other kanji: cards and choices right. Then the first typed question is wrong.
  for (let i = 0; i < 2 * (NEW_PER_DAY - 1); i++) await passStep(page, await shown(page));
  const typed = await shown(page);
  expect(typed.kind).toBe('typed');
  expect(typed.kanji).not.toBe(missed.kanji);
  await type(page, 'nonsense');
  await verdict(page, 'Not quite');
  await expect(page.getByText('This one comes back later in the session.')).toBeVisible();
  await resume(page);

  const rest = await finish(page);
  const kinds = (kanji: string) => rest.filter((s) => s.kanji === kanji).map((s) => s.kind);
  // The missed choice is back after five others; its typed question waits until later.
  expect(rest.map((s) => s.kind)).toEqual(['choice', ...Array<string>(NEW_PER_DAY).fill('typed')]);
  expect(rest[0]!.kanji).toBe(missed.kanji);
  expect(rest.slice(-2).map((s) => s.kanji)).toEqual([missed.kanji, typed.kanji]);
  expect(kinds(missed.kanji)).toEqual(['choice', 'typed']);
  expect(kinds(typed.kanji)).toEqual(['typed']);
  await expect(fact(page, 'Answers')).toHaveText('12');
  await expect(fact(page, 'Right first time')).toHaveText('8 of 10');
  // Both kanji are new: every typed answer counts, the repeat too (W09-5).
  const reviews = await reviewsOf(await userId(email));
  const saved = (kanji: string) =>
    reviews.filter((r) => r.item_id === kanji).map((r) => [r.correct, r.counts_for_scheduling]);
  expect(saved(missed.kanji)).toEqual([
    [false, false],
    [true, false],
    [true, true],
  ]);
  expect(saved(typed.kanji)).toEqual([
    [true, false],
    [false, true],
    [true, true],
  ]);
});

test('answers given while the network is down are saved exactly once, also if the tab is closed', async ({
  page,
  context,
}) => {
  const email = 'offline@example.test';
  await signUp(page, email);
  await start(page);
  await passStep(page, await shown(page));

  // The first request reaches the server, but its reply is lost; then the network is gone.
  let requests = 0;
  let firstSaved = false;
  await page.route('**/api/v1/sessions/*/answers', async (route) => {
    if (++requests === 1) firstSaved = (await route.fetch()).ok();
    await route.abort('internetdisconnected');
  });
  await passStep(page, await shown(page));
  await expect(page.getByText(/Your answers are not saved yet/)).toBeVisible();
  await expect.poll(() => requests).toBeGreaterThan(1);
  expect(firstSaved).toBe(true);
  await page.unroute('**/api/v1/sessions/*/answers');
  await expect(page.getByText(/Your answers are not saved yet/)).toBeHidden({ timeout: 15_000 });

  // W11-3: two more without a network, one of them wrong, and the tab is closed.
  const id = await userId(email);
  const before = (await reviewsOf(id)).length;
  await context.setOffline(true);
  // A card with its choice, and the next card.
  for (let i = 0; i < 3; i++) await passStep(page, await shown(page));
  const missed = await shown(page);
  const wrong = (await options(page).allInnerTexts())
    .map((t) => t.replace(/^\d\s*/, ''))
    .find((t) => t !== missed.keyword)!;
  await choose(page, wrong);
  await verdict(page, 'Not quite');
  await resume(page);
  await expect(page.getByText(/They are also kept on this device/)).toBeVisible();
  const left = await page.getByText(/^\d+ left$/).innerText();
  await page.close();
  expect(await reviewsOf(id)).toHaveLength(before);

  await context.setOffline(false);
  const again = await context.newPage();
  await again.goto('/home');
  await expect(again.getByText(`with ${left.replace(' left', ' questions')} left.`)).toBeVisible();
  await expect.poll(async () => (await reviewsOf(id)).length).toBe(before + 2);
  expect(await seriousIssues(again)).toEqual([]);
  await again.getByRole('link', { name: 'Continue' }).click();
  await expect(again.getByText(left)).toBeVisible();
  const rest = await finish(again);
  expect(rest.filter((s) => s.kanji === missed.kanji).map((s) => s.kind)).toEqual([
    'choice',
    'typed',
  ]);
  await expect(fact(again, 'Answers')).toHaveText('11');
  expect(await reviewsOf(id)).toHaveLength(11);
  await again.getByRole('link', { name: 'Back to Home' }).click();
  await expect(again.getByRole('button', { name: 'Start studying' })).toBeVisible();
});

test('a known kanji is skipped, also after a reload; then a word joins in turn with new kanji', async ({
  page,
}) => {
  const email = 'word@example.test';
  await signUp(page, email);
  const id = await userId(email);
  await atNoon(id);
  await start(page);
  // W10-6: one press, and its questions are gone.
  const { kanji: skipped } = await shown(page);
  await expect(page.getByText('10 left')).toBeVisible();
  await page.getByRole('button', { name: 'I already know this' }).click();
  await expect(page.getByText('8 left')).toBeVisible();
  await page.reload();
  await expect(page.getByText('8 left')).toBeVisible();
  const firstDay = await finish(page);
  expect(firstDay).toHaveLength(3 * (NEW_PER_DAY - 1));
  expect(firstDay.map((s) => s.kanji)).not.toContain(skipped);
  await expect(fact(page, 'New kanji started')).toHaveText(String(NEW_PER_DAY - 1));
  await expect(fact(page, 'Kanji you already knew')).toHaveText('1');
  await expect(fact(page, 'New words started')).toHaveText('0');
  expect(
    await rows(
      `SELECT item_id, stability FROM memory.memory_trace
        WHERE user_id = $1 AND source = 'self_report'`,
      id,
    ),
  ).toEqual([{ item_id: skipped, stability: 14 }]);

  // The next day, with all five kanji remembered well and none of them due.
  await db.query(
    `UPDATE memory.memory_trace
        SET stability = 10, created_at = created_at - interval '1 day',
            last_review_at = last_review_at - interval '1 day'
      WHERE user_id = $1`,
    [id],
  );
  await page.getByRole('link', { name: 'Back to Home' }).click();
  // W11-2: from here to the summary by keyboard alone.
  await expect(page.getByRole('button', { name: 'Start studying' })).toBeVisible();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    if ((await page.locator(':focus').innerText()) === 'Start studying') break;
  }
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^New (kanji|word)$/)).toBeVisible();
  await askForHelp(page);
  const steps: Shown[] = [];
  for (let step = await shown(page); step.kind !== 'done'; step = await shown(page)) {
    if (step.kind === 'card' && step.about === 'word')
      expect(await seriousIssues(page)).toEqual([]);
    steps.push(step);
    await passByKeyboard(page, step);
  }
  expect(steps.some((s) => s.isReading)).toBe(true);
  const started = (about: Shown['about']) =>
    steps.filter((s) => s.about === about && s.kind === 'card').map((s) => s.kanji);
  const [words, kanji] = [started('word'), started('kanji')];
  // Yesterday only kanji started, so a word has the first turn.
  expect(words.length).toBeGreaterThan(0);
  expect([0, 1]).toContain(words.length - kanji.length);
  for (const word of words) {
    const own = steps.filter((s) => s.about === 'word' && s.kanji === word).map((s) => s.kind);
    // One card, then the reading (typed) and the meaning (a choice, then typed) in any mix.
    expect(own[0]).toBe('card');
    expect(own.slice(1).sort()).toEqual(['choice', 'typed', 'typed']);
  }
  await expect(fact(page, 'New words started')).toHaveText(String(words.length));
  await expect(fact(page, 'New kanji started')).toHaveText(String(kanji.length));
  const traces = await rows(
    `SELECT facet FROM memory.memory_trace WHERE user_id = $1 AND item_type = 'word'`,
    id,
  );
  expect(traces.map((t) => t.facet).sort()).toEqual([
    ...words.map(() => 'context'),
    ...words.map(() => 'word_meaning'),
  ]);
});
