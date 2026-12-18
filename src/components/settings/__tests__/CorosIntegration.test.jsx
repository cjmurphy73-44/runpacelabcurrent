import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CorosIntegration from '../CorosIntegration';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/api/base44Client', () => ({ base44: { functions: { invoke: mocks.invoke } } }));

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CorosIntegration athleteId="athlete-1" />
    </QueryClientProvider>,
  );
}

// Sprint 0 regression: a rejected status check used to render "Not connected",
// which made a broken deploy and a genuinely empty account indistinguishable.
describe('COROS connection state', () => {
  beforeEach(() => mocks.invoke.mockReset());
  afterEach(cleanup);

  // A rejected call is covered directly by the contract test (failed: true).
  // Here the provider answers with a status the app cannot interpret, which must
  // still read as unavailable rather than as a disconnection.
  it('reports an unavailable status instead of claiming the account is not connected', async () => {
    mocks.invoke.mockResolvedValue({ data: null });
    renderCard();
    expect(await screen.findByText(/Connection state unavailable right now/)).toBeTruthy();
    expect(screen.queryByText('Not connected')).toBeNull();
  });

  it('still says not connected when the provider confirms there is no connection', async () => {
    mocks.invoke.mockResolvedValue({ data: { connected: false, needs_reconnect: false } });
    renderCard();
    expect(await screen.findByText('Not connected')).toBeTruthy();
  });

  it('uses the shared last-sync wording once a sync has been reported', async () => {
    mocks.invoke.mockResolvedValue({
      data: { connected: true, needs_reconnect: false, last_sync_at: '2026-12-01T06:54:00Z' },
    });
    renderCard();
    expect(await screen.findByText(/^Last sync /)).toBeTruthy();
  });

  it('asks for a reconnect when the authorization expired', async () => {
    mocks.invoke.mockResolvedValue({ data: { connected: false, needs_reconnect: true } });
    renderCard();
    expect(await screen.findByText(/Authorization expired\. Reconnect/)).toBeTruthy();
    expect(screen.queryByText('Not connected')).toBeNull();
  });
});