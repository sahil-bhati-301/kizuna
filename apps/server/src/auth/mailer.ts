// The Mailer port (W06-1 AC2): magic-link emails go through it. Resend in staging and production,
// an in-memory outbox in development and tests. Plain text only.

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export interface MemoryMailer extends Mailer {
  /** Every message sent, oldest first. */
  readonly outbox: readonly MailMessage[];
}

/** Keeps messages in memory (development and tests). */
export function createMemoryMailer(): MemoryMailer {
  const outbox: MailMessage[] = [];
  return {
    outbox,
    async send(message) {
      outbox.push({ to: message.to, subject: message.subject, text: message.text });
    },
  };
}

const RESEND_URL = 'https://api.resend.com/emails';

/** Sends through Resend's HTTP API. `fetch` is injectable so tests need no network. */
export function createResendMailer(opts: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): Mailer {
  const doFetch = opts.fetch ?? globalThis.fetch;
  return {
    async send(message) {
      const res = await doFetch(RESEND_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${opts.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: opts.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
      });
      // Never include the response body or the recipient: neither belongs in a log line.
      if (!res.ok) throw new Error(`Resend rejected the email (HTTP ${res.status})`);
    },
  };
}

/** Memory outbox in development and test; Resend in production (config requires its settings). */
export function selectMailer(
  config: { NODE_ENV: string; RESEND_API_KEY?: string | undefined; MAIL_FROM?: string | undefined },
  deps: { fetch?: typeof fetch } = {},
): Mailer & { readonly outbox?: readonly MailMessage[] } {
  if (config.NODE_ENV === 'development' || config.NODE_ENV === 'test') return createMemoryMailer();
  if (!config.RESEND_API_KEY || !config.MAIL_FROM) {
    throw new Error('selectMailer: RESEND_API_KEY and MAIL_FROM are required in production');
  }
  return createResendMailer({
    apiKey: config.RESEND_API_KEY,
    from: config.MAIL_FROM,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
}
