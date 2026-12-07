import { expect, test } from '@playwright/test';

// Browser-free checks use `request` with maxRedirects 0 so nothing follows into Google.
const origin = (baseURL: string | undefined) => new URL(baseURL ?? '').origin;

test('/ loads', async ({ page }) => {
  const res = await page.goto('/');
  expect(res?.status()).toBeLessThan(400);
  await expect(page.locator('body')).not.toBeEmpty();
});

test('/api/ready is 200 with a semver', async ({ request }) => {
  const res = await request.get('/api/ready');
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { semver?: string };
  expect(body.semver).toMatch(/^\d+\.\d+\.\d+/);
});

test('/api/v1/me is 401 without a session', async ({ request }) => {
  const res = await request.get('/api/v1/me', { maxRedirects: 0 });
  expect(res.status()).toBe(401);
});

test('Google sign-in starts at accounts.google.com, with Secure HttpOnly SameSite=Lax cookies', async ({
  request,
  baseURL,
}) => {
  const res = await request.post('/api/auth/sign-in/social', {
    headers: { origin: origin(baseURL) },
    data: { provider: 'google', callbackURL: '/', disableRedirect: true, timezone: 'UTC' },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(200);
  const { url } = (await res.json()) as { url?: string };
  expect(new URL(url ?? '').hostname).toBe('accounts.google.com');
  const redirectUri = new URL(url!).searchParams.get('redirect_uri') ?? '';
  expect(redirectUri).toBe(`${origin(baseURL)}/api/auth/callback/google`);

  // AC2: the cookies the auth route sets (OAuth state) carry the session cookie attributes.
  if (new URL(baseURL ?? '').protocol === 'https:') {
    const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie');
    expect(cookies.length).toBeGreaterThan(0);
    for (const c of cookies) {
      expect(c.value).toMatch(/;\s*Secure/i);
      expect(c.value).toMatch(/;\s*HttpOnly/i);
      expect(c.value).toMatch(/;\s*SameSite=Lax/i);
    }
  }
});

test('a magic-link request returns 200', async ({ request, baseURL }) => {
  const res = await request.post('/api/auth/sign-in/magic-link', {
    headers: { origin: origin(baseURL) },
    data: { email: 'smoke+staging@example.com', timezone: 'UTC', callbackURL: '/' },
  });
  expect(res.status()).toBe(200);
});
