import { expect, test, type Page } from '@playwright/test';
import { toRomaji } from 'wanakana';
import { seriousIssues, signUp } from './helpers';
import { choose, fact, passStep, resume, shown, start, verdict } from './session-steps';

// W11-4: one short path in the browser engines of phones, over a plain address that is not
// `localhost`, as from a phone in the home network. A phone's own keyboard cannot be tested here:
// docs/runbooks/devices.md.

const WIDTHS = [320, 390];
/** What an open keyboard leaves of a small phone's screen. */
const HALF_HEIGHT = 330;

/** Runs `check` at both widths and gives the screen its own size back. */
async function atEachWidth(
  page: Page,
  height: number | null,
  check: (width: number) => Promise<void>,
) {
  const own = page.viewportSize()!;
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: height ?? own.height });
    await check(width);
  }
  await page.setViewportSize(own);
}

/** AC 2: nothing scrolls sideways, and a finger can hit every control. */
async function fits(page: Page): Promise<void> {
  await atEachWidth(page, null, async (width) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('a, button, input, summary')].flatMap((el) => {
        // A radio button is as large as its label. Links inside a sentence are exempt (WCAG 2.5.8).
        const target = el.closest('label') ?? el;
        const { width: w, height: h, left, right } = target.getBoundingClientRect();
        if (w === 0 || h === 0 || getComputedStyle(el).display === 'inline') return [];
        // Inside the padding of the page, so inside its card.
        const isOut = el.closest('main') !== null && (left < 16 || right > innerWidth - 16);
        const least = el.matches('button, a[href="/home"]') ? 44 : 24;
        return isOut || h < least || w < 24 ? [`${el.textContent || el.id}: ${w} × ${h}`] : [];
      }),
    );
    expect(small).toEqual([]);
  });
}

/** AC 2: with a keyboard open, the button can be scrolled to, and nothing covers it. */
async function reachable(page: Page, name: 'Check' | 'Continue'): Promise<void> {
  await atEachWidth(page, HALF_HEIGHT, async () => {
    const button = page.getByRole('button', { name });
    await button.click({ trial: true });
    await expect(button).toBeInViewport({ ratio: 0.95 });
    if (name !== 'Check') return;
    // The question and what is typed stay on the screen with it.
    await expect(page.getByRole('textbox')).toBeInViewport({ ratio: 0.95 });
    await expect(page.locator('#question [lang="ja"]').first()).toBeInViewport({ ratio: 0.95 });
  });
}

test('a phone: sign in, learn, type a reading, reload, finish', async ({ page }, { project }) => {
  await page.goto('/sign-in');
  expect(await page.evaluate(() => [isSecureContext, 'randomUUID' in crypto])).toEqual([
    false,
    false,
  ]);
  await expect(page.getByLabel('Email address')).toBeVisible();
  await fits(page);
  const email = `${project.name}@example.test`;
  await signUp(page, email);
  await fits(page);

  // Where a real phone finds its link.
  await page.goto('/dev/mailbox');
  await expect(page.getByRole('link', { name: `Sign in as ${email}` })).toBeVisible();
  await fits(page);
  await page.goto('/study');

  // All five kanji of the day are known, so that words, with their readings, come at once.
  await start(page);
  for (let i = 0; i < 5; i++) {
    const { kanji } = await shown(page);
    await page.getByRole('button', { name: 'I already know this' }).tap();
    await expect(page.getByRole('heading', { level: 1 }).getByText(kanji)).toBeHidden();
  }
  await expect(page.getByText('Done for today')).toBeVisible();
  await fits(page);
  await page.getByRole('link', { name: 'Back to Home' }).tap();
  await fits(page);
  await start(page);

  const seen = new Set<string>();
  let reloaded = false;
  for (let step = await shown(page); step.kind !== 'done'; step = await shown(page)) {
    const what =
      step.kind === 'card' ? `card of a ${step.about}` : step.isReading ? 'reading' : step.kind;
    const isFirst = !seen.has(what);
    seen.add(what);
    if (isFirst) {
      await fits(page);
      if (step.kind === 'card') await reachable(page, 'Continue');
      if (step.kind === 'typed') await reachable(page, 'Check');
    }
    if (isFirst && what === 'choice') {
      expect(await seriousIssues(page)).toEqual([]);
      await choose(page, step.keyword);
      await verdict(page, 'Right');
      await fits(page);
      await reachable(page, 'Continue');
      await resume(page);
      await shown(page);
      // The browser forgets the page, not the place (W11-3).
      const left = await page.getByText(/^\d+ left$/).innerText();
      await page.reload();
      await expect(page.getByText(left)).toBeVisible();
      reloaded = true;
    } else if (isFirst && what === 'reading') {
      await page.getByRole('button', { name: 'Help' }).tap();
      await expect(page.getByRole('dialog', { name: 'Help' })).toBeVisible();
      await fits(page);
      await page.getByRole('button', { name: 'Close' }).tap();
      await page.getByRole('textbox').tap();
      // Key by key: kana appear, and marking gets the whole reading.
      await page.keyboard.type(toRomaji(step.keyword));
      await expect(page.getByRole('textbox')).toHaveValue(/^[ぁ-ゖー]+n?$/);
      await page.getByRole('button', { name: 'Check' }).tap();
      await verdict(page, 'Right');
      await resume(page);
    } else await passStep(page, step);
  }
  expect([...seen].sort()).toEqual([
    'card of a kanji',
    'card of a word',
    'choice',
    'reading',
    'typed',
  ]);
  expect(reloaded).toBe(true);
  await expect(fact(page, 'Right first time')).toHaveText(/^(\d+) of \1$/);
});
