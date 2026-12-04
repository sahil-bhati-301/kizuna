// W06-1 AC2: email goes through a `Mailer` port: an in-memory outbox in dev and tests, a Resend
// adapter in staging and production. No network: the Resend adapter takes an injected fetch.
//
// Expected API (apps/server/src/auth/mailer.ts):
//   interface MailMessage { to: string; subject: string; text: string }
//   interface Mailer { send(message: MailMessage): Promise<void> }
//   createMemoryMailer(): Mailer & { readonly outbox: readonly MailMessage[] }
//   createResendMailer({ apiKey, from, fetch? }): Mailer   // POST https://api.resend.com/emails
//   selectMailer(config, deps): memory when NODE_ENV is development or test, Resend in production
import { describe, expect, it } from 'vitest';
import * as mailerModule from './mailer.js';

type MailMessage = { to: string; subject: string; text: string };
type Mailer = { send(message: MailMessage): Promise<void> };
const m = mailerModule as unknown as {
  createMemoryMailer(): Mailer & { readonly outbox: readonly MailMessage[] };
  createResendMailer(opts: { apiKey: string; from: string; fetch?: typeof fetch }): Mailer;
  selectMailer(
    config: { NODE_ENV: string; RESEND_API_KEY?: string; MAIL_FROM?: string },
    deps?: { fetch?: typeof fetch },
  ): Mailer & { readonly outbox?: readonly MailMessage[] };
};

const message: MailMessage = {
  to: 'learner@example.test',
  subject: 'Sign in to Kizuna',
  text: 'https://kizuna.test/api/auth/magic-link/verify?token=abc',
};

describe('Mailer port (W06-1 AC2)', () => {
  it('memory mailer keeps every sent message in order', async () => {
    const mailer = m.createMemoryMailer();
    await mailer.send(message);
    await mailer.send({ ...message, to: 'second@example.test' });
    expect(mailer.outbox).toEqual([message, { ...message, to: 'second@example.test' }]);
  });

  it('Resend adapter posts one plain-text email with a bearer key', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ id: 'email-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const mailer = m.createResendMailer({
      apiKey: 're_test_key',
      from: 'Kizuna <hello@kizuna.test>',
      fetch: fakeFetch,
    });
    await mailer.send(message);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init.method).toBe('POST');
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get('authorization')).toBe('Bearer re_test_key');
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body.from).toBe('Kizuna <hello@kizuna.test>');
    expect([body.to].flat()).toEqual(['learner@example.test']);
    expect(body.subject).toBe(message.subject);
    expect(body.text).toBe(message.text);
  });

  it('Resend adapter rejects when Resend answers with an error status', async () => {
    const fakeFetch = (async () =>
      new Response('{"message":"bad"}', { status: 422 })) as unknown as typeof fetch;
    const mailer = m.createResendMailer({ apiKey: 'k', from: 'a@kizuna.test', fetch: fakeFetch });
    await expect(mailer.send(message)).rejects.toThrow();
  });

  it('selects the memory outbox in development and test, Resend in production', async () => {
    for (const NODE_ENV of ['development', 'test']) {
      const mailer = m.selectMailer({ NODE_ENV });
      expect(Array.isArray(mailer.outbox), NODE_ENV).toBe(true);
    }
    let sent = 0;
    const fakeFetch = (async () => {
      sent += 1;
      return new Response('{"id":"x"}', { status: 200 });
    }) as unknown as typeof fetch;
    const prod = m.selectMailer(
      { NODE_ENV: 'production', RESEND_API_KEY: 're_live', MAIL_FROM: 'hello@kizuna.test' },
      { fetch: fakeFetch },
    );
    await prod.send(message);
    expect(sent).toBe(1);
    expect(prod.outbox).toBeUndefined();
  });
});
