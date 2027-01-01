'use client';

import { Button } from '@kizuna/ui';
import { useQuery } from '@tanstack/react-query';

type Message = { to: string; text: string };

export function MailboxCheck() {
  const { data, error, refetch } = useQuery({
    queryKey: ['dev-mailbox'],
    queryFn: async () => {
      const answer = await fetch('/api/dev/mailbox');
      if (!answer.ok) throw new Error(`The mailbox answered ${answer.status}`);
      return ((await answer.json()) as { messages: Message[] }).messages;
    },
  });
  const links = (data ?? []).flatMap(({ to, text }) => {
    const href = /https?:\/\/\S+/.exec(text)?.[0];
    return href ? [{ to, href }] : [];
  });
  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Local mailbox</h1>
      <p>No email is sent on your own computer. The newest sign-in link comes first.</p>
      {error ? <p role="alert">{error.message}</p> : null}
      {data && links.length === 0 ? <p>No links yet.</p> : null}
      <ul className="flex flex-col gap-3">
        {links.reverse().map(({ to, href }) => (
          <li key={href}>
            <Button asChild className="h-auto min-h-11 w-full break-all py-2">
              <a href={href}>Sign in as {to}</a>
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="outline" onClick={() => void refetch()}>
        Look again
      </Button>
    </main>
  );
}
