'use client';

import { cn } from '@kizuna/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { navItems } from './nav';

/**
 * App frame: a sidebar from 768 px (md) up and a bottom tab bar below it. Both are real
 * navigation landmarks; CSS hides one, so a screen reader only ever sees the visible one.
 */
export function AppFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const current = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined;

  // A running session fills the screen and has its own way out (web.md 7.1).
  if (pathname.startsWith('/study/'))
    return (
      <main id="main" className="mx-auto min-h-dvh max-w-2xl p-4 md:p-8">
        {children}
      </main>
    );

  return (
    <div className="min-h-dvh md:pl-60">
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-border bg-card p-4 md:flex">
        <p className="px-3 py-4 text-xl font-semibold">
          Kizuna <span lang="ja">絆</span>
        </p>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {navItems.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={current(href)}
              className={cn(
                'flex h-11 items-center gap-3 rounded-md px-3 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring',
                current(href) && 'bg-accent text-accent-foreground',
              )}
            >
              <Icon aria-hidden className="size-5" />
              {label}
            </Link>
          ))}
        </nav>
      </aside>

      <main id="main" className="mx-auto max-w-3xl p-4 pb-24 md:p-8">
        {children}
      </main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {navItems.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={current(href)}
            className={cn(
              'flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring',
              current(href) ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            <Icon aria-hidden className="size-5" />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
