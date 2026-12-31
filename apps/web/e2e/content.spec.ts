import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

// W10-4 AC 4 and 6: the published files, through the API and the browser's own storage. The page
// /dev/kanji/<kanji> exists in development only.

test('kanji details are fetched once and then kept by the browser', async ({ page }) => {
  await signUp(page, 'details@example.test');
  const files: string[] = [];
  page.on('request', (r) => {
    const path = /\/dev\/content\/releases\/0\.0\.0-e2e\/(.+)$/.exec(r.url())?.[1];
    if (path) files.push(path.replace(/\.[0-9a-f]{16}\./, '.'));
  });

  await page.goto('/dev/kanji/日');
  await expect(page.getByText('4 strokes')).toBeVisible();
  await expect(page.getByText(/KanjiVG, copyright .* CC BY-SA 3\.0/)).toBeVisible();
  expect(files.sort()).toEqual(['kanji/65e5.json', 'strokes/65e5.svg', 'web-index.json']);

  // A second visit asks for nothing that is kept.
  files.length = 0;
  await page.reload();
  await expect(page.getByText('4 strokes')).toBeVisible();
  expect(files).toEqual([]);

  // Another kanji needs only its own two files.
  await page.goto('/dev/kanji/本');
  await expect(page.getByText('5 strokes')).toBeVisible();
  expect(files.sort()).toEqual(['kanji/672c.json', 'strokes/672c.svg']);

  // A kanji that is not in the release has none.
  await page.goto('/dev/kanji/休');
  await expect(page.getByText('No details')).toBeVisible();
});
