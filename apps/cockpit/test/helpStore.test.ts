/**
 * ------------------------------------------------------------------
 *  Title    |  Help progress is saved a second after it changes
 *  Ref      |  help/store.ts · EF1b (test hygiene)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The save to Core waits a second for the next change.
 *           |  A test that ended inside that second used to leave it
 *           |  to fire into the next one, and a stand-in for the call
 *           |  that answers nothing made it throw ("Cannot read
 *           |  properties of undefined (reading 'catch')") where no
 *           |  test could catch it. Now the save tolerates a call that
 *           |  returns nothing, can be sent now or dropped, and the
 *           |  test setup drops it after every test.
 *  How      |  Fake timers; the api call is a stand-in.
 * ------------------------------------------------------------------
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { ...real.api, put: vi.fn() } };
});

import { cancelHelp, flushHelp, useHelp } from '../src/help/store';
import { api } from '../src/lib/api';

const put = api.put as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  put.mockReset();
  useHelp.getState().resetHelp();
  cancelHelp();
  put.mockClear();
});
afterEach(() => {
  cancelHelp();
  vi.useRealTimers();
});

describe('the help save', () => {
  it('goes to Core a second after the last change, once', async () => {
    put.mockResolvedValue({});
    useHelp.getState().done('palette');
    useHelp.getState().done('settings');
    await vi.advanceTimersByTimeAsync(999);
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0]).toBe('/ui-state/help');
    const body = put.mock.calls[0]?.[1] as { value: { checklist: Record<string, boolean> } } | undefined;
    expect(body?.value.checklist.palette).toBe(true);
    expect(body?.value.checklist.settings).toBe(true);
  });

  it('does not throw when the call answers nothing (a stand-in that returns undefined)', async () => {
    put.mockReturnValue(undefined);
    useHelp.getState().done('cite');
    await expect(vi.advanceTimersByTimeAsync(1_500)).resolves.not.toThrow();
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('does not throw when the call fails', async () => {
    put.mockRejectedValue(new Error('down'));
    useHelp.getState().done('branch');
    await vi.advanceTimersByTimeAsync(1_500);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('can be dropped, so nothing fires after a test has ended', async () => {
    useHelp.getState().done('flow');
    cancelHelp();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(put).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can be sent now (the window is closing)', async () => {
    put.mockResolvedValue({});
    useHelp.getState().done('source');
    flushHelp();
    await vi.advanceTimersByTimeAsync(0);
    expect(put).toHaveBeenCalledTimes(1);
    // And not again when the second runs out.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when nothing changed', async () => {
    useHelp.getState().done('palette');
    cancelHelp();
    put.mockClear();
    useHelp.getState().done('palette'); // already done: no change, no save
    await vi.advanceTimersByTimeAsync(2_000);
    expect(put).not.toHaveBeenCalled();
  });
});
