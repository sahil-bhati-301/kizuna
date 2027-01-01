#!/usr/bin/env node
// Checks a running `pnpm dev` the way a person would: opens the site, asks for a sign-in link,
// reads it from the local mailbox and signs in. Used by the Windows CI job.
//   node scripts/check-local.mjs
//   node scripts/check-local.mjs --phone   after `pnpm dev:phone`: at the address a phone opens
import { findAddress } from './dev-phone.mjs';

const host = process.argv[2] === '--phone' ? await findAddress() : 'localhost';
const site = `http://${host}:3000`;
const end = Date.now() + 180_000;

async function waitFor(path) {
  for (;;) {
    const status = await fetch(`${site}${path}`).then(
      (r) => r.status,
      () => 'no answer',
    );
    if (status === 200) return console.log(`ok   ${path}`);
    if (Date.now() > end) throw new Error(`${path} did not become ready (last: ${status})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

try {
  await waitFor('/api/ready'); // API, database and kanji data, through the web app
  await waitFor('/sign-in');
  const email = `check-${Date.now()}@example.com`;
  const asked = await fetch(`${site}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: site },
    body: JSON.stringify({ email, callbackURL: '/' }),
  });
  if (!asked.ok) throw new Error(`asking for a link: ${asked.status} ${await asked.text()}`);
  const mailbox = await (await fetch(`${site}/api/dev/mailbox`)).text();
  const link = /http:\/\/[\w.]+:3000\/api\/auth\/[^\s"\\<]+/.exec(mailbox)?.[0];
  if (!mailbox.includes(email) || !link?.startsWith(`${site}/`))
    throw new Error('no sign-in link in the local mailbox');
  const signedIn = await fetch(link.replaceAll('&amp;', '&'), { redirect: 'manual' });
  if (!signedIn.headers.get('set-cookie')?.includes('session'))
    throw new Error(`the link did not sign in: ${signedIn.status}`);
  console.log('ok   signed in with the emailed link');

  // The kanji files of `pnpm content:load`, as the browser asks for them.
  const cookie = signedIn.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const json = async (url, init) => {
    const answer = await fetch(url, init);
    if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
    return answer.json();
  };
  const release = await json(`${site}/api/v1/content/release`, { headers: { cookie } });
  const indexUrl = new URL(release.indexUrl, site);
  const { kanji } = await json(indexUrl);
  const detail = await json(new URL(kanji['日'].detail, indexUrl));
  if (detail.kanji.literal !== '日') throw new Error('the file of 日 is about another kanji');
  console.log(`ok   details of ${Object.keys(kanji).length} kanji`);
} catch (e) {
  console.error(`failed: ${e.message}`);
  process.exitCode = 1;
}
