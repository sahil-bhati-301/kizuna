import type { Metadata, Viewport } from 'next';
import { Noto_Sans_JP } from 'next/font/google';
import type { ReactNode } from 'react';
import { ApiProvider } from '../shared/api';
import './globals.css';

const notoSansJp = Noto_Sans_JP({
  variable: '--font-noto-sans-jp',
  display: 'swap',
  // Japanese glyphs arrive in unicode-range slices, loaded only when a lang="ja" span needs them.
  preload: false,
});

export const metadata: Metadata = {
  title: { default: 'Kizuna', template: '%s · Kizuna' },
  description: 'Adaptive kanji learning.',
};

/** An open keyboard makes the page smaller on Android, so what sticks to the bottom stays visible. */
export const viewport: Viewport = { interactiveWidget: 'resizes-content' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={notoSansJp.variable}>
      <body>
        <ApiProvider>{children}</ApiProvider>
      </body>
    </html>
  );
}
