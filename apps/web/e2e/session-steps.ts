import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';

// What a learner sees and does in a session, for every browser test.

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

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
export const resume = (page: Page) => page.getByRole('button', { name: 'Continue' }).click();
export type Shown = {
  kind: 'card' | 'choice' | 'typed' | 'done';
  about: 'kanji' | 'word';
  /** The kanji or word itself. */
  kanji: string;
  /** The right answer. */
  keyword: string;
  isReading: boolean;
};

/** What the session shows now, apart from feedback. */
export async function shown(page: Page): Promise<Shown> {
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

export const options = (page: Page) => page.getByRole('listitem').getByRole('button');
export const choose = (page: Page, text: string) =>
  options(page)
    .filter({ hasText: new RegExp(`^\\d?\\s*${text.replace(/[^\w\s]/g, '\\$&')}$`) })
    .click();
export async function type(page: Page, text: string) {
  await page.getByLabel(/^(Meaning|Reading, in kana or romaji)$/).fill(text);
  await page.getByRole('button', { name: 'Check' }).click();
}
export const verdict = (page: Page, text: 'Right' | 'Not quite') =>
  expect(page.getByText(text, { exact: true })).toBeVisible();

/** Answers what is shown right, or goes past a card, and stands before the next step. */
export async function passStep(page: Page, step: Shown): Promise<void> {
  if (step.kind === 'choice') await choose(page, step.keyword);
  if (step.kind === 'typed') await type(page, step.keyword);
  if (step.kind !== 'card') await verdict(page, 'Right');
  await resume(page);
}
export async function finish(page: Page): Promise<Shown[]> {
  const steps: Shown[] = [];
  for (;;) {
    const step = await shown(page);
    if (step.kind === 'done') return steps;
    steps.push(step);
    await passStep(page, step);
  }
}
export const start = (page: Page) => page.getByRole('button', { name: 'Start studying' }).click();
export const fact = (page: Page, label: string) =>
  page.locator('dl > div').filter({ hasText: label }).locator('dd');
