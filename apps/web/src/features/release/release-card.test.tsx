import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiProvider, createWebApiClient } from '../../shared/api';
import { ReleaseCard } from './release-card';

afterEach(cleanup);

const renderWith = (fetchMock: (r: Request) => Promise<Response>) =>
  render(
    <ApiProvider client={createWebApiClient({ baseUrl: 'http://localhost/api', fetch: fetchMock })}>
      <ReleaseCard />
    </ApiProvider>,
  );

describe('ReleaseCard', () => {
  it("shows /api/ready's release semver", async () => {
    const seen: string[] = [];
    const fetchMock = async (request: Request) => {
      seen.push(new URL(request.url).pathname);
      return Response.json({
        status: 'ready',
        checks: { database: 'up' },
        release: { semver: '1.4.2' },
      });
    };
    renderWith(fetchMock);
    expect((await screen.findByTestId('release-semver')).textContent).toBe('1.4.2');
    expect(seen).toEqual(['/api/ready']);
  });

  it('shows an alert when the API answers 503', async () => {
    renderWith(async () =>
      Response.json(
        {
          type: 'about:blank',
          title: 'Unavailable',
          status: 503,
          detail: 'Index not loaded',
          instance: '/ready',
          requestId: 'r1',
        },
        { status: 503, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Index not loaded');
  });
});
