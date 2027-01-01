import AxeBuilder from '@axe-core/playwright';
import { expect, type Cookie, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';

/**
 * Reads the newest magic link for `email` from the dev mailbox (test-only endpoint). Links lead to
 * `localhost`; a phone test gets it for the address it uses itself.
 */
export async function magicLink(page: Page, email: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const res = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
    const { messages } = (await res.json()) as { messages: { text: string }[] };
    const last = messages.at(-1);
    const link = last?.text.match(/https?:\/\/\S+/)?.[0];
    if (link) return link.replace(new URL(link).origin, new URL(page.url()).origin);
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
  // Away from localhost the server's redirect leads back there: open the page at this address.
  await page.goto('/study');
  await page.getByRole('radio', { name: /^5 minutes/ }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/study$/);
}

/**
 * As `signUp`, for tests that are not about signing in. The API sends five sign-in links per address
 * in ten minutes, so these tests share one (W11-4): the first signs in, and for each later one the
 * same sign-in is handed to a new learner with the same settings and no history. Kept in a file,
 * because Playwright starts a new process after a failed test.
 */
export async function newLearner(page: Page, email: string): Promise<void> {
  const file = process.env.E2E_SHARED_SIGN_IN!;
  const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL });
  await db.connect();
  try {
    let id: string;
    if (existsSync(file)) {
      const shared = JSON.parse(readFileSync(file, 'utf8')) as { id: string; cookies: Cookie[] };
      id = randomUUID();
      const copy = (table: string, key: string, change: object) =>
        db.query(
          `INSERT INTO identity.${table}
           SELECT (jsonb_populate_record(t, $2::jsonb)).* FROM identity.${table} t WHERE ${key} = $1`,
          [shared.id, JSON.stringify(change)],
        );
      await copy('"user"', 'id', { id, email });
      await copy('user_settings', 'user_id', { user_id: id });
      await copy('user_schedule_history', 'user_id', { user_id: id });
      await db.query('UPDATE identity.session SET user_id = $2 WHERE user_id = $1', [
        shared.id,
        id,
      ]);
      await page.context().addCookies(shared.cookies);
      await page.goto('/study');
    } else {
      await signUp(page, email);
      const found = await db.query<{ id: string }>(
        'SELECT id FROM identity."user" WHERE email = $1',
        [email],
      );
      id = found.rows[0]!.id;
    }
    writeFileSync(file, JSON.stringify({ id, cookies: await page.context().cookies() }));
  } finally {
    await db.end();
  }
}
