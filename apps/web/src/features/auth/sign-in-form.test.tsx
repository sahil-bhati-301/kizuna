import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRequestError } from '../../shared/api';
import { renderWithApi } from '../../test-utils';
import { SignInForm } from './sign-in-form';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const submit = (email: string) => {
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
};

describe('SignInForm', () => {
  it('idle: a labelled email field, the email button and Google', () => {
    renderWithApi(<SignInForm next="/home" />);
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends the email, the browser timezone and the next path, then shows "check your email"', async () => {
    const { authApi } = renderWithApi(<SignInForm next="/study" />);
    submit(' you@example.com ');
    const note = await screen.findByRole('status');
    expect(note.textContent).toContain('Check your email');
    expect(note.textContent).toContain('you@example.com');
    expect(authApi.requestMagicLink).toHaveBeenCalledWith({
      email: 'you@example.com',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      callbackURL: '/study',
    });
    await waitFor(() => expect(document.activeElement).toBe(note));
  });

  it('sent: resend is disabled for 60 s, counts down, then sends again', async () => {
    // Manual clock only: a clock that follows real time made the 60 s label
    // flaky under CI load (it could already read 59 s when first found).
    vi.useFakeTimers();
    const { authApi } = renderWithApi(<SignInForm next="/home" />);
    submit('you@example.com');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const resend = screen.getByRole('button', { name: 'Resend link in 60 s' });
    expect((resend as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByRole('button', { name: 'Resend link in 30 s' })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    const ready = screen.getByRole('button', { name: 'Resend link' }) as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    fireEvent.click(ready);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(authApi.requestMagicLink).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Resend link in 60 s' })).toBeTruthy();
  });

  it('invalid email: plain message, nothing sent, focus on the message', async () => {
    const { authApi } = renderWithApi(<SignInForm next="/home" />);
    submit('not-an-email');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('valid email');
    expect(authApi.requestMagicLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(alert);
    expect(screen.getByLabelText('Email address').getAttribute('aria-invalid')).toBe('true');
  });

  it('429: says there were too many attempts', async () => {
    renderWithApi(<SignInForm next="/home" />, {
      authApi: {
        requestMagicLink: async () => {
          throw new AuthRequestError('rate-limited', 600);
        },
      },
    });
    submit('you@example.com');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Too many sign-in attempts');
    expect(alert.textContent).toContain('10 minute');
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });

  it('network error: says the server could not be reached', async () => {
    renderWithApi(<SignInForm next="/home" />, {
      authApi: {
        requestMagicLink: async () => {
          throw new AuthRequestError('network');
        },
      },
    });
    submit('you@example.com');
    expect((await screen.findByRole('alert')).textContent).toContain('could not reach the server');
  });

  it('a server-side 400 shows the invalid-email message', async () => {
    renderWithApi(<SignInForm next="/home" />, {
      authApi: {
        requestMagicLink: async () => {
          throw new AuthRequestError('invalid');
        },
      },
    });
    submit('you@example.com');
    expect((await screen.findByRole('alert')).textContent).toContain('valid email');
  });

  it('Continue with Google sends the timezone and goes to the returned URL', async () => {
    const navigate = vi.fn();
    const { authApi } = renderWithApi(<SignInForm next="/home" navigate={navigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('https://accounts.google.test/auth'));
    expect(authApi.startGoogle).toHaveBeenCalledWith({
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      callbackURL: '/home',
    });
  });

  it('"Use a different email" returns to the form', async () => {
    renderWithApi(<SignInForm next="/home" />);
    submit('you@example.com');
    fireEvent.click(await screen.findByRole('button', { name: 'Use a different email' }));
    expect(screen.getByLabelText('Email address')).toBeTruthy();
  });
});

beforeEach(() => undefined);
