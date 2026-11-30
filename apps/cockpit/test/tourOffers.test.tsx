/**
 * H4 acceptance (the unit form of the e2e check): the first run is offered once and teaches the three things;
 * an hour of normal use then gets no more offers; later offers appear when they become relevant, at most one
 * an hour, never during an answer, and none in Focus or Do not disturb; a kind turned off stays off. A test
 * counts the offers.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let facts = {
  ready: true,
  experience: null as null,
  pro: false,
  desktop: false,
  privateOpen: false,
  models: 1,
  approvals: 0,
  notebooks: 0,
  threads: 0,
  paletteOpen: false,
  paletteScope: 'all',
};
const gates = { runActive: false, focus: false, dnd: false, hintsOff: false };
vi.mock('../src/help/useTourFacts', () => ({
  useTourFacts: () => facts,
  offerGates: () => gates,
}));

import { OFFER_DELAY_MS, OfferWatcher } from '../src/help/OfferWatcher';
import { OFFER_GAP_MS } from '../src/help/offers';
import { cancelHelp, useHelp } from '../src/help/store';
import { UI_LEAVES } from '../src/settings/uiLeaves';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const HOUR = OFFER_GAP_MS;
const offers = () => useNotify.getState().history.map((n) => n.title);

async function pass(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
  facts = { ...facts, notebooks: 0, threads: 0, privateOpen: false, approvals: 0 };
  Object.assign(gates, { runActive: false, focus: false, dnd: false, hintsOff: false });
  useNotify.setState({ toasts: [], history: [] });
  useHelp.getState().resetHelp();
  useUi.setState({ offersOff: {} });
  cancelHelp();
});
afterEach(() => {
  cancelHelp();
  vi.useRealTimers();
});

describe('the balance for a new person', () => {
  it('offers the first-run tour once, and an hour of normal use brings no more offers', async () => {
    const view = render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual(['Three things to know']);
    // The person starts the tour from the offer.
    const offer = useNotify.getState().history[0];
    act(() => offer?.action?.run());
    expect(useHelp.getState().tour?.id).toBe('first-run');
    act(() => useHelp.getState().endTour('done'));

    // An hour of normal use: a thread, a second notebook, work going on. One notebook, then a second.
    facts = { ...facts, threads: 1, notebooks: 1 };
    view.rerender(<OfferWatcher />);
    await pass(30 * 60 * 1000);
    facts = { ...facts, threads: 4, notebooks: 1 };
    view.rerender(<OfferWatcher />);
    await pass(29 * 60 * 1000);
    expect(offers()).toHaveLength(1);
  });

  it('offers "Notebooks can share sources" when a second notebook exists, once, after the hour', async () => {
    facts = { ...facts, threads: 2, notebooks: 1 };
    const view = render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual([]);
    useHelp.getState().madeOffer(Date.now() - 10 * 60 * 1000);
    facts = { ...facts, notebooks: 2 };
    view.rerender(<OfferWatcher />);
    // Ten minutes after another offer: it waits for the hour to be up.
    await pass(40 * 60 * 1000);
    expect(offers()).toEqual([]);
    await pass(10 * 60 * 1000 + OFFER_DELAY_MS);
    expect(offers()).toEqual(['Notebooks can share sources']);
    await pass(3 * HOUR);
    expect(offers()).toHaveLength(1);
  });

  it('makes one offer an hour even when two are due', async () => {
    facts = { ...facts, threads: 2, notebooks: 2, privateOpen: true };
    render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual(['This notebook is private']);
    await pass(HOUR - 1_000);
    expect(offers()).toHaveLength(1);
  });
});

describe('what holds an offer back', () => {
  it('waits out an answer in progress', async () => {
    gates.runActive = true;
    facts = { ...facts, threads: 2, notebooks: 2 };
    render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual([]);
  });

  it('makes none in Focus mode or Do not disturb, or while an approval waits', async () => {
    facts = { ...facts, threads: 2, notebooks: 2 };
    for (const hold of [{ focus: true }, { dnd: true }, { hintsOff: true }]) {
      Object.assign(gates, { runActive: false, focus: false, dnd: false, hintsOff: false }, hold);
      const view = render(<OfferWatcher />);
      await pass(OFFER_DELAY_MS + 100);
      view.unmount();
    }
    Object.assign(gates, { focus: false, dnd: false, hintsOff: false });
    facts = { ...facts, approvals: 1 };
    render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual([]);
  });

  it('stays quiet about a kind that was turned off in Hints and tips', async () => {
    useUi.setState({ offersOff: { start: true } });
    render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual([]);
  });

  it('offers the private notebook tour the first time one is open, then never again', async () => {
    facts = { ...facts, threads: 2, notebooks: 1, privateOpen: true };
    const view = render(<OfferWatcher />);
    await pass(OFFER_DELAY_MS + 100);
    expect(offers()).toEqual(['This notebook is private']);
    act(() => useNotify.getState().history[0]?.action?.run());
    expect(useHelp.getState().tour?.id).toBe('private-notebooks');
    act(() => useHelp.getState().endTour('skipped'));
    facts = { ...facts, privateOpen: false };
    view.rerender(<OfferWatcher />);
    facts = { ...facts, privateOpen: true };
    view.rerender(<OfferWatcher />);
    await pass(2 * HOUR);
    expect(offers()).toHaveLength(1);
  });
});

describe('Notifications > Hints and tips', () => {
  it('turns a kind off, remembers it per kind, and turns it back on', () => {
    const leaf = UI_LEAVES['ui.offer.sources'];
    expect(leaf?.get(useUi.getState())).toBe(true);
    act(() => leaf?.set(false));
    expect(useUi.getState().offersOff).toEqual({ sources: true });
    expect(leaf?.get(useUi.getState())).toBe(false);
    expect(UI_LEAVES['ui.offer.private']?.get(useUi.getState())).toBe(true);
    act(() => leaf?.set(true));
    expect(useUi.getState().offersOff).toEqual({});
  });
});
