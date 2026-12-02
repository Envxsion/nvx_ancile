/**
 * ------------------------------------------------------------------
 *  Title    |  Pairing in the Cockpit
 *  Ref      |  docs/permissions.md (Owner actions)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A browser is paired only by a confirm. This checks the
 *           |  three screens that hold it: the waiting screen with its
 *           |  match code, the question a connected window asks, and
 *           |  the Paired browsers list with Remove.
 * ------------------------------------------------------------------
 */

import { PAIR_ASK_NOTICE_PREFIX, SESSION_REPLACED } from '@nvx/contracts/session';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectScreen, useConnectGate } from '../src/app/ConnectScreen';
import { ApiCallError, api } from '../src/lib/api';
import { BINDINGS } from '../src/lib/events';
import { pairingKeys } from '../src/pairing/api';
import { PairedBrowsersView } from '../src/pairing/PairedBrowsers';
import { PairingAskView } from '../src/pairing/PairingAsk';

/** An em dash or an en dash: neither belongs in the product's words. */
const DASHES = new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-trace-id': 'a'.repeat(32) },
  });

beforeEach(() => useConnectGate.setState({ needed: false, replaced: false }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('a browser holding the old sign-in', () => {
  it('raises the gate with the one-time reconnect explained, and the other refusal does not', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json(
        {
          error: {
            code: SESSION_REPLACED,
            title: 'This browser needs to be connected again',
            hint: 'Run `pnpm pair`.',
            retryable: false,
            trace_id: 'a'.repeat(32),
            attempts: [],
            context: { service: 'core' },
          },
        },
        401,
      ),
    );
    const err = await api.get('/threads').catch((e) => e);
    expect(err).toBeInstanceOf(ApiCallError);
    expect(useConnectGate.getState()).toMatchObject({ needed: true, replaced: true });

    render(<ConnectScreen />);
    const said = screen.getByRole('status').textContent ?? '';
    expect(said).toMatch(/connected the old way/i);
    expect(said).toMatch(/one click, once/i);
    expect(document.body.textContent).not.toMatch(DASHES);
  });

  it('says nothing of the old way to a browser that was never connected', () => {
    useConnectGate.setState({ needed: true, replaced: false });
    render(<ConnectScreen />);
    expect(screen.queryByText(/the old way/i)).toBeNull();
    expect(screen.getByText(/waits for you to confirm it/i)).toBeTruthy();
  });

  it('says so when five browsers are already waiting', () => {
    window.history.replaceState(null, '', '/?pair=busy');
    render(<ConnectScreen />);
    expect(screen.getByRole('status').textContent).toMatch(/five browsers are already waiting/i);
  });
});

describe('the waiting screen', () => {
  const status = (s: string, extra: Record<string, unknown> = {}) =>
    json({ status: s, match_code: '4821', expires_in_s: 95, next: '/', ...extra });

  it('shows the match code and what to do, and asks Core how the request stands', async () => {
    window.history.replaceState(null, '', '/?pairing=waiting');
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(status('waiting'));
    render(<ConnectScreen />);
    expect(screen.getByRole('heading', { name: 'Waiting for you to confirm' })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('4821').tagName).toBe('CODE'));
    expect(screen.getByText('Match code')).toBeTruthy();
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/session/pair/status');
    expect(screen.getByText(/1:35 more/)).toBeTruthy();
    expect(screen.getByText(/already connected/i)).toBeTruthy();
    expect(screen.getByText(/terminal where you ran pnpm pair/i)).toBeTruthy();
    // It never asks for anything to be typed.
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('goes in once the request is approved, and only to a path on this site', async () => {
    window.history.replaceState(null, '', '/?pairing=waiting');
    const assign = vi.fn();
    const was = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...was, search: was.search, assign },
    });
    try {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(status('approved', { next: '//elsewhere.example' }));
      render(<ConnectScreen />);
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
      expect(assign).not.toHaveBeenCalledWith('//elsewhere.example');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: was });
    }
  });

  it('says plainly when the request was declined or ended', async () => {
    window.history.replaceState(null, '', '/?pairing=waiting');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(status('declined'));
    const { unmount } = render(<ConnectScreen />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Not connected' })).toBeTruthy());
    expect(screen.getByText(/declined/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    unmount();
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(status('expired'));
    render(<ConnectScreen />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'That request ended' })).toBeTruthy());
  });
});

describe('the question a connected window asks', () => {
  const ask = {
    id: 'prq_1',
    match_code: '4821',
    browser: 'Firefox on Windows',
    asked_by: 'node',
    address: 'localhost:7700',
    asked_at: '2026-12-01T09:00:00.000Z',
    expires_in_s: 100,
  };

  it('says where the request came from and offers Pair this browser and Decline', () => {
    const onPair = vi.fn();
    const onDecline = vi.fn();
    render(<PairingAskView ask={ask} busy={false} onPair={onPair} onDecline={onDecline} onLater={vi.fn()} />);
    expect(screen.getByRole('dialog').textContent).toContain(
      'A browser on this computer asks to be paired as you. Pair it?',
    );
    expect(screen.getByText('Firefox on Windows')).toBeTruthy();
    expect(screen.getByText('localhost:7700')).toBeTruthy();
    expect(screen.getByText('node')).toBeTruthy();
    expect(screen.getByText('4821')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(onPair).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Pair this browser' }));
    expect(onPair).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toMatch(DASHES);
  });

  it('leaves out who asked for the code when it did not say', () => {
    render(
      <PairingAskView
        ask={{ ...ask, asked_by: null }}
        busy={false}
        onPair={vi.fn()}
        onDecline={vi.fn()}
        onLater={vi.fn()}
      />,
    );
    expect(screen.queryByText('Asked for by')).toBeNull();
  });

  it('hides on Escape without answering, and a press outside does nothing', () => {
    const onPair = vi.fn();
    const onDecline = vi.fn();
    const onLater = vi.fn();
    render(<PairingAskView ask={ask} busy={false} onPair={onPair} onDecline={onDecline} onLater={onLater} />);
    fireEvent.pointerDown(document.body);
    expect(onLater).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onLater).toHaveBeenCalledTimes(1);
    expect(onPair).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();
  });

  it('is told at once when a browser asks, not on a timer', () => {
    const stale = BINDINGS.notification.stale;
    expect(stale?.({ id: `${PAIR_ASK_NOTICE_PREFIX}prq_1`, level: 'info', title: 'x' } as never)).toEqual([
      pairingKeys.asks,
    ]);
    expect(stale?.({ id: 'ntf_something_else', level: 'info', title: 'x' } as never)).toEqual([]);
  });
});

describe('Settings, This computer, Paired browsers', () => {
  const items = [
    {
      id: 'brw_1',
      name: 'Chrome on Windows',
      how: 'confirmed' as const,
      paired_at: '2026-12-01T09:00:00.000Z',
      last_seen_at: '2026-12-01T09:30:00.000Z',
      current: true,
    },
    {
      id: 'brw_2',
      name: 'NVX Ancile desktop',
      how: 'desktop' as const,
      paired_at: '2026-11-20T09:00:00.000Z',
      last_seen_at: '2026-11-30T21:30:00.000Z',
      current: false,
    },
  ];

  it('lists each browser with how and when it was paired and last used, and marks this one', () => {
    render(<PairedBrowsersView items={items} onRemove={vi.fn()} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('Chrome on Windows')).toBeTruthy();
    expect(screen.getByText('(this one)')).toBeTruthy();
    expect(screen.getByText(/Confirmed in a connected window/)).toBeTruthy();
    expect(screen.getByText(/The desktop app/)).toBeTruthy();
    expect(screen.getAllByText(/Last used/)).toHaveLength(2);
    // Times are in 12-hour form.
    expect(document.body.textContent).toMatch(/\b\d{1,2}:\d{2} (am|pm)\b/i);
    expect(document.body.textContent).not.toMatch(DASHES);
  });

  it('Remove asks for that browser only', () => {
    const onRemove = vi.fn();
    render(<PairedBrowsersView items={items} onRemove={onRemove} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1] as HTMLElement);
    expect(onRemove).toHaveBeenCalledWith(items[1]);
  });

  it('says so when no browser is paired', () => {
    render(<PairedBrowsersView items={[]} onRemove={vi.fn()} />);
    expect(screen.getByText('No browser is paired.')).toBeTruthy();
  });
});
