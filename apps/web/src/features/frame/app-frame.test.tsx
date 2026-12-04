import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/study' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AppFrame } from './app-frame';

afterEach(cleanup);

describe('AppFrame', () => {
  it('renders the five destinations in the sidebar and the tab bar', () => {
    render(<AppFrame>content</AppFrame>);
    const navs = screen.getAllByRole('navigation', { hidden: true });
    expect(navs).toHaveLength(2);
    for (const nav of navs) {
      const labels = [...nav.querySelectorAll('a')].map((a) => a.textContent);
      expect(labels).toEqual(['Home', 'Study', 'Insights', 'Progress', 'Profile']);
    }
  });

  it('marks the current page and hides the sidebar below md', () => {
    const { container } = render(<AppFrame>content</AppFrame>);
    expect(container.querySelectorAll('a[aria-current="page"]')).toHaveLength(2);
    expect(container.querySelector('aside')!.className).toMatch(/\bhidden\b.*\bmd:flex\b/);
    expect(container.querySelector('nav.fixed')!.className).toContain('md:hidden');
  });

  it('wraps the page in a main landmark with lang="ja" on the brand kanji', () => {
    const { container } = render(<AppFrame>content</AppFrame>);
    expect(screen.getByRole('main').textContent).toBe('content');
    expect(container.querySelector('[lang="ja"]')!.textContent).toBe('絆');
  });
});
