import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MailboxCheck } from './mailbox-check';

export const metadata: Metadata = { title: 'Local mailbox' };

/** Development only (W11-4): the sign-in links as links, for a phone, where copying is hard. */
export default function DevMailboxPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <MailboxCheck />;
}
