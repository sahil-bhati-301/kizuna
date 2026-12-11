import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meBody, problem, renderWithApi, routerMock } from '../../test-utils';
import { OnboardingForm } from './onboarding-form';

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));

beforeEach(() => routerMock.replace.mockReset());
afterEach(cleanup);

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function api(onPatch?: (body: unknown) => Response) {
  const patches: unknown[] = [];
  const fetch = async (request: Request) => {
    if (request.method === 'PATCH') {
      const body: unknown = await request.json();
      patches.push(body);
      return (
        onPatch?.(body) ??
        Response.json({ ...meBody({ onboarded: true }, 20), pendingSchedule: null })
      );
    }
    return Response.json(meBody());
  };
  return { fetch, patches };
}

describe('OnboardingForm', () => {
  it('offers the four goals and the detected timezone, all labelled', async () => {
    renderWithApi(<OnboardingForm next="/home" />, { fetch: api().fetch });
    expect(await screen.findByRole('radio', { name: /5 minutes/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /10 minutes/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /20 minutes/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Clear all due/ })).toBeTruthy();
    expect((screen.getByLabelText('Your timezone') as HTMLInputElement).value).toBe(zone);
  });

  it('saves goal and timezone in one PATCH, marks onboarding done and goes to next', async () => {
    const { fetch, patches } = api();
    renderWithApi(<OnboardingForm next="/study" />, { fetch });
    fireEvent.click(await screen.findByRole('radio', { name: /20 minutes/ }));
    fireEvent.change(screen.getByLabelText('Your timezone'), { target: { value: 'Asia/Tokyo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/study'));
    expect(patches).toEqual([{ dailyGoal: 20, timezone: 'Asia/Tokyo', completeOnboarding: true }]);
  });

  it('can pick "Clear all due"', async () => {
    const { fetch, patches } = api();
    renderWithApi(<OnboardingForm next="/home" />, { fetch });
    fireEvent.click(await screen.findByRole('radio', { name: /Clear all due/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ dailyGoal: 'clear-all-due' });
  });

  it('rejects a timezone that is not in the list and focuses the message', async () => {
    const { fetch, patches } = api();
    renderWithApi(<OnboardingForm next="/home" />, { fetch });
    await screen.findByRole('radio', { name: /5 minutes/ });
    fireEvent.change(screen.getByLabelText('Your timezone'), { target: { value: 'Mars/Base' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Choose a timezone');
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(patches).toHaveLength(0);
  });

  it('shows a message when saving fails', async () => {
    renderWithApi(<OnboardingForm next="/home" />, { fetch: api(() => problem(500)).fetch });
    await screen.findByRole('radio', { name: /5 minutes/ });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect((await screen.findByRole('alert')).textContent).toContain('could not save');
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('sends a visitor without a session to /sign-in', async () => {
    renderWithApi(<OnboardingForm next="/home" />, { fetch: async () => problem(401) });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/sign-in?next=%2Fhome'));
  });

  it('appears once: an onboarded user is sent on', async () => {
    renderWithApi(<OnboardingForm next="/home" />, {
      fetch: async () => Response.json(meBody({ onboarded: true })),
    });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/home'));
  });
});
