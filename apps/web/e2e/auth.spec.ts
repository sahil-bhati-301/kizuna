import { expect, test, type Page } from '@playwright/test';
import { magicLink, seriousIssues } from './helpers';

/**
 * W10-4 AC 4 and 6, for a signed-in learner: the published files, through the API and the browser's
 * own storage. Part of another test, because the API sends only five sign-in links in ten minutes
 * and the other tests use them. /dev/kanji/<kanji> exists in development only.
 */
async function detailsAreKept(page: Page): Promise<void> {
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
}

test('a visitor without a session is sent to sign-in with next', async ({ page }) => {
  await page.goto('/study?week=2');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fstudy%3Fweek%3D2$/);
  await expect(page.getByRole('heading', { name: 'Sign in to Kizuna' })).toBeVisible();
  expect(await seriousIssues(page)).toEqual([]);
});

test('magic link, onboarding once, Home, sign-out and guard again', async ({ page }) => {
  const email = 'learner@example.test';
  await page.goto('/study');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fstudy$/);

  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  const note = page.getByRole('status').filter({ hasText: 'Check your email' });
  await expect(note).toBeVisible();
  await expect(note).toBeFocused();
  await expect(page.getByRole('button', { name: /Resend link in \d+ s/ })).toBeDisabled();

  await page.goto(await magicLink(page, email));
  // First visit: no goal yet, so the guard sends the learner to onboarding, keeping next.
  await expect(page).toHaveURL(/\/onboarding\?next=%2Fstudy$/);
  await expect(page.getByRole('heading', { name: 'Set your daily goal' })).toBeVisible();
  expect(await seriousIssues(page)).toEqual([]);
  await page.getByRole('radio', { name: /20 minutes/ }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/study$/);

  // Onboarding appears once.
  await page.goto('/onboarding');
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText('Daily goal:')).toContainText('20 minutes');
  expect(await seriousIssues(page)).toEqual([]);

  // A signed-in user visiting sign-in goes Home.
  await page.goto('/sign-in');
  await expect(page).toHaveURL(/\/home$/);

  await test.step('kanji details are fetched once and then kept by the browser', () =>
    detailsAreKept(page));
  await page.goto('/home');

  await page.getByRole('link', { name: 'Profile' }).last().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.goto('/home');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhome$/);
});
