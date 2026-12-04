import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meBody, problem, renderWithApi, routerMock } from '../../test-utils';
import { AuthGuard } from './auth-guard';

let pathname = '/study';
let search = 'week=2';
vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));

beforeEach(() => {
  routerMock.replace.mockReset();
  pathname = '/study';
  search = 'week=2';
});
afterEach(cleanup);

const guarded = () => (
  <AuthGuard>
    <p>secret page</p>
  </AuthGuard>
);

describe('AuthGuard', () => {
  it('401 sends the visitor to /sign-in with next and renders nothing private', async () => {
    renderWithApi(guarded(), { fetch: async () => problem(401) });
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith('/sign-in?next=%2Fstudy%3Fweek%3D2'),
    );
    expect(screen.queryByText('secret page')).toBeNull();
  });

  it('a signed-in user who has not onboarded goes to /onboarding with next', async () => {
    renderWithApi(guarded(), { fetch: async () => Response.json(meBody()) });
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith('/onboarding?next=%2Fstudy%3Fweek%3D2'),
    );
    expect(screen.queryByText('secret page')).toBeNull();
  });

  it('an onboarded user sees the page', async () => {
    renderWithApi(guarded(), { fetch: async () => Response.json(meBody({ onboarded: true })) });
    expect(await screen.findByText('secret page')).toBeTruthy();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('a server error shows a retry instead of redirecting', async () => {
    renderWithApi(guarded(), { fetch: async () => problem(503) });
    expect((await screen.findByRole('alert')).textContent).toContain('could not load');
    expect(routerMock.replace).not.toHaveBeenCalled();
  });
});
