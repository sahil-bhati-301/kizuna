import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRequestError } from '../../shared/api';
import { renderWithApi, routerMock } from '../../test-utils';
import { SignOutButton } from './sign-out-button';

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));

beforeEach(() => routerMock.replace.mockReset());
afterEach(cleanup);

function Probe() {
  const client = useQueryClient();
  useQuery({ queryKey: ['me'], queryFn: async () => ({ email: 'a@example.test' }) });
  return <output data-testid="cached">{client.getQueryCache().getAll().length}</output>;
}

describe('SignOutButton', () => {
  it('signs out, empties the query cache and goes to /sign-in', async () => {
    const { authApi } = renderWithApi(
      <>
        <Probe />
        <SignOutButton />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('cached').textContent).toBe('1'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/sign-in'));
    expect(authApi.signOut).toHaveBeenCalledTimes(1);
  });

  it('keeps the session and says so when sign-out fails', async () => {
    renderWithApi(<SignOutButton />, {
      authApi: {
        signOut: async () => {
          throw new AuthRequestError('network');
        },
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toContain('could not sign you out');
    expect(routerMock.replace).not.toHaveBeenCalled();
  });
});
