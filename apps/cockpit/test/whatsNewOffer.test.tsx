/**
 * H5a: the What is new offer is quiet and made once, after the update, to a workspace that already had threads.
 * It opens the 0.2.0 page in the guide. A new install is never offered it (its first-steps list teaches), and
 * the page stays in the guide for everyone. Through the real component, with the thread list as the only fake.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let threadList: { id: string }[] | undefined;
let approvalList: { id: string }[] = [];
vi.mock('../src/lib/data', () => ({
  useThreads: () => ({ data: threadList }),
  useApprovals: () => ({ data: approvalList }),
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(() => Promise.resolve({})), put: vi.fn(() => Promise.resolve()) } };
});

import { cancelHelp, useHelp } from '../src/help/store';
import {
  NEWS_ARTICLE,
  NEWS_OFFER_ID,
  NEWS_RELEASE,
  newsVerdict,
  shouldOffer,
  WhatsNewOffer,
} from '../src/help/WhatsNewOffer';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const base = { threads: 3, hintsSeen: [] as string[], touring: false, automated: false };

describe('the rules', () => {
  it('names the release the guide page is for', () => {
    expect(NEWS_RELEASE).toBe('0.2.0');
    expect(NEWS_ARTICLE).toBe('whats-new-0-2-0');
    expect(NEWS_OFFER_ID).toBe('offer:whats-new:0.2.0');
  });

  it('offers once to a workspace that has threads', () => {
    expect(newsVerdict(base)).toBe('offer');
    expect(shouldOffer(base)).toBe(true);
    expect(newsVerdict({ ...base, hintsSeen: [NEWS_OFFER_ID] })).toBe('never');
  });

  it('still offers when the 0.1.1 offer was seen: that was a different release', () => {
    expect(newsVerdict({ ...base, hintsSeen: ['offer:whats-new:0.1.1'] })).toBe('offer');
  });

  it('waits while the list loads, while a tour runs and under automation', () => {
    expect(newsVerdict({ ...base, threads: undefined })).toBe('later');
    expect(newsVerdict({ ...base, touring: true })).toBe('later');
    expect(newsVerdict({ ...base, automated: true })).toBe('later');
  });

  it('never offers to a new install, which learns from the first-steps list', () => {
    expect(newsVerdict({ ...base, threads: 0 })).toBe('never');
  });
});

describe('the offer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useHelp.getState().resetHelp();
    cancelHelp();
    useNotify.setState({ toasts: [], history: [] });
    useUi.setState({ helpOpen: false, helpArticle: null });
    threadList = [{ id: 't1' }];
    approvalList = [];
    useUi.setState({ focusMode: false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    cancelHelp();
  });

  const run = async () => {
    render(<WhatsNewOffer />);
    await act(async () => {
      vi.advanceTimersByTime(9_000);
    });
  };

  it('is one quiet notice with one button, made once, that opens the page in the guide', async () => {
    await run();
    const toasts = useNotify.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.title).toBe('New in 0.2.0');
    expect(toasts[0]?.action?.label).toBe('See what is new');
    expect(`${toasts[0]?.title}${toasts[0]?.body}`).not.toContain('\u2014');
    expect(useHelp.getState().hintsSeen).toContain(NEWS_OFFER_ID);

    act(() => toasts[0]?.action?.run());
    expect(useUi.getState().helpOpen).toBe(true);
    expect(useUi.getState().helpArticle).toBe(NEWS_ARTICLE);

    // A second window, or a reload, does not make it again.
    cleanup();
    useNotify.setState({ toasts: [], history: [] });
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
  });

  it('says nothing to a new install, and does not come back when its first thread is made', async () => {
    threadList = [];
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    expect(useHelp.getState().hintsSeen).toContain(NEWS_OFFER_ID);
    cleanup();
    threadList = [{ id: 't1' }];
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
  });

  it('waits for the thread list instead of guessing', async () => {
    threadList = undefined;
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    expect(useHelp.getState().hintsSeen).not.toContain(NEWS_OFFER_ID);
  });

  it('waits for the quiet moments every other offer waits for, then comes once', async () => {
    useUi.setState({ focusMode: true });
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    // The hint is not used up by waiting: the moment it comes it is made.
    expect(useHelp.getState().hintsSeen).not.toContain(NEWS_OFFER_ID);
    useUi.setState({ focusMode: false });
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(useNotify.getState().toasts).toHaveLength(1);
    expect(useHelp.getState().hintsSeen).toContain(NEWS_OFFER_ID);
  });

  it('waits while an approval is waiting, the gate wins', async () => {
    approvalList = [{ id: 'a1' }];
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    approvalList = [];
    cleanup();
    await run();
    expect(useNotify.getState().toasts).toHaveLength(1);
  });

  it('counts as the offer of the hour, and waits when another was made in the last hour', async () => {
    useHelp.getState().madeOffer(Date.now() - 10 * 60_000);
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(51 * 60_000);
    });
    expect(useNotify.getState().toasts).toHaveLength(1);
    // Made at the first look after the hour was up, within a minute or two of it.
    expect(useHelp.getState().lastOfferAt).toBeGreaterThan(Date.now() - 120_000);
  });

  it('keeps the toast quiet under automation, as it always did', async () => {
    const was = Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver');
    Object.defineProperty(navigator, 'webdriver', { value: true, configurable: true });
    await run();
    expect(useNotify.getState().toasts).toHaveLength(0);
    if (was) Object.defineProperty(Navigator.prototype, 'webdriver', was);
    else Reflect.deleteProperty(navigator, 'webdriver');
  });
});
