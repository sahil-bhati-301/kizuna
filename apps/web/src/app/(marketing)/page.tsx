import { Button } from '@kizuna/ui';
import Link from 'next/link';

export default function LandingPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6">
      <h1 className="text-4xl font-bold">
        Kizuna <span lang="ja">絆</span>
      </h1>
      <p className="text-lg text-muted-foreground">Placeholder for the marketing site.</p>
      <div>
        <Button asChild>
          <Link href="/home">Open the app</Link>
        </Button>
      </div>
    </main>
  );
}
