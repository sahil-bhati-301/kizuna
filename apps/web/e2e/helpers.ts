import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Reads the newest magic link for `email` from the dev mailbox (test-only endpoint). */
export async function magicLink(page: Page, email: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const res = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
    const { messages } = (await res.json()) as { messages: { text: string }[] };
    const last = messages.at(-1);
    const link = last?.text.match(/https?:\/\/\S+/)?.[0];
    if (link) return link;
    await page.waitForTimeout(250);
  }
  throw new Error('no magic link arrived');
}

export const seriousIssues = async (page: Page) =>
  (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze()
  ).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

/** A new learner, signed in by email link, with a goal of 5 minutes, on the Study page. */
export async function signUp(page: Page, email: string): Promise<void> {
  await page.goto('/study');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.goto(await magicLink(page, email));
  await page.getByRole('radio', { name: /^5 minutes/ }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/study$/);
}
