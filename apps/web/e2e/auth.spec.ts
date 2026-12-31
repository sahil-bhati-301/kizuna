import { expect, test } from '@playwright/test';
import { magicLink, seriousIssues } from './helpers';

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

  await page.getByRole('link', { name: 'Profile' }).last().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.goto('/home');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhome$/);
});
