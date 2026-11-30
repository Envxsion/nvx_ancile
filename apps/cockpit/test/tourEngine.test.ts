/**
 * H4: the tour engine's rules, without a screen. Branches pass over the steps that are not for this person;
 * a step whose state is already true is done; the card never covers what it lights or the gate, at any
 * window size; and the offer rule holds everything back that it should.
 */
import { describe, expect, it } from 'vitest';
import {
  dueOffer,
  mayOffer,
  OFFER_GAP_MS,
  OFFERS,
  type OfferContext,
  type OfferMoments,
  offerId,
} from '../src/help/offers';
import { type Box, placeCard } from '../src/help/tourBox';
import { holds, NO_FACTS, nextShown, passOver, type TourFacts } from '../src/help/tourFacts';
import type { TourStep } from '../src/help/tourTypes';
import { CONDITIONS } from '../src/help/tourTypes';

const facts = (over: Partial<TourFacts> = {}): TourFacts => ({
  ...NO_FACTS,
  ready: true,
  models: 1,
  ...over,
});
const step = (over: Partial<TourStep> = {}): TourStep => ({ title: 't', body: 'b', ...over });

describe('conditions and branches', () => {
  it('answers every named condition', () => {
    for (const c of CONDITIONS) expect(typeof holds(c, facts()), c).toBe('boolean');
  });

  it('keeps the branches in pairs: exactly one of each holds', () => {
    for (const f of [
      facts(),
      facts({ pro: true, desktop: true, privateOpen: true, experience: 'experienced' }),
    ]) {
      expect(holds('beginner', f)).not.toBe(holds('experienced', f));
      expect(holds('pro', f)).not.toBe(holds('free', f));
      expect(holds('private', f)).not.toBe(holds('not-private', f));
      expect(holds('desktop', f)).not.toBe(holds('browser', f));
    }
  });

  it('treats a person who has not said as a beginner', () => {
    expect(holds('beginner', facts({ experience: null }))).toBe(true);
  });

  it('does not guess "no model yet" before the lists have loaded', () => {
    const loading = facts({ ready: false, models: 0 });
    expect(holds('no-model', loading)).toBe(false);
    expect(holds('has-model', loading)).toBe(false);
    expect(holds('no-model', facts({ models: 0 }))).toBe(true);
  });

  it('passes over a step whose branch does not hold, and marks one whose state is already true done', () => {
    expect(passOver(step({ when: ['no-model'] }), facts())).toBe('skip');
    expect(passOver(step({ when: ['no-model'] }), facts({ models: 0 }))).toBeNull();
    expect(passOver(step({ when: ['experienced', 'pro'] }), facts({ experience: 'experienced' }))).toBe(
      'skip',
    );
    expect(passOver(step({ done: 'has-model' }), facts())).toBe('done');
    expect(passOver(step({ done: 'has-model' }), facts({ models: 0 }))).toBeNull();
  });

  it('finds the next step to show, past the ones passed over', () => {
    const steps = [step(), step({ when: ['pro'] }), step({ done: 'has-model' }), step()];
    expect(nextShown(steps, 1, facts())).toBe(3);
    expect(nextShown(steps, 1, facts({ pro: true }))).toBe(1);
    expect(nextShown(steps, 4, facts())).toBe(4);
  });
});

describe('where the card goes', () => {
  const inside = (p: { left: number; top: number }, w: number, h: number, vw: number, vh: number) =>
    p.left >= 8 && p.top >= 8 && p.left + w <= vw - 8 && p.top + h <= vh - 8;
  const hits = (p: { left: number; top: number }, w: number, h: number, b: Box) =>
    p.left < b.x + b.w && p.left + w > b.x && p.top < b.y + b.h && p.top + h > b.y;

  it('stays inside the window and off every lit place, at three window sizes', () => {
    for (const [vw, vh] of [
      [1280, 800],
      [768, 600],
      [390, 760],
    ] as const) {
      const targets: Box[] = [
        { x: vw / 2 - 60, y: vh - 80, w: 120, h: 40 },
        { x: 20, y: 12, w: 100, h: 28 },
      ];
      const p = placeCard({ targets, side: 'top', w: 320, h: 180, vw, vh });
      expect(inside(p, 320, 180, vw, vh), `${vw} inside`).toBe(true);
      for (const t of targets) expect(hits(p, 320, 180, t), `${vw} covers a lit place`).toBe(false);
    }
  });

  it('never covers the gate', () => {
    const vw = 1024;
    const vh = 700;
    const gate: Box = { x: 362, y: 150, w: 300, h: 400 };
    const target: Box = { x: 500, y: 600, w: 80, h: 30 };
    const p = placeCard({ targets: [target], side: 'top', w: 320, h: 160, vw, vh, avoid: [gate] });
    expect(hits(p, 320, 160, gate)).toBe(false);
    expect(hits(p, 320, 160, target)).toBe(false);
  });

  it('moves when the window is made smaller', () => {
    const t: Box = { x: 700, y: 400, w: 100, h: 40 };
    const wide = placeCard({ targets: [t], side: 'right', w: 320, h: 160, vw: 1400, vh: 800 });
    const narrow = placeCard({ targets: [t], side: 'right', w: 320, h: 160, vw: 900, vh: 800 });
    expect(wide).not.toEqual(narrow);
    expect(inside(narrow, 320, 160, 900, 800)).toBe(true);
  });

  it('sits in the middle when it points at nothing', () => {
    const p = placeCard({ targets: [], w: 320, h: 160, vw: 1000, vh: 700 });
    expect(p).toEqual({ left: 340, top: 270 });
  });
});

describe('the offer rule', () => {
  const ok: OfferContext = {
    now: 10_000_000,
    lastOfferAt: null,
    runActive: false,
    approvals: 0,
    focus: false,
    dnd: false,
    touring: false,
    hintsOff: false,
    automated: false,
  };

  it('allows an offer when nothing holds it back', () => {
    expect(mayOffer(ok)).toBe(true);
  });

  it('holds it back during a run, an approval, Focus, Do not disturb, a tour, with hints off, or under automation', () => {
    for (const over of [
      { runActive: true },
      { approvals: 1 },
      { focus: true },
      { dnd: true },
      { touring: true },
      { hintsOff: true },
      { automated: true },
    ])
      expect(mayOffer({ ...ok, ...over }), JSON.stringify(over)).toBe(false);
  });

  it('allows at most one an hour', () => {
    expect(mayOffer({ ...ok, lastOfferAt: ok.now - OFFER_GAP_MS + 1 })).toBe(false);
    expect(mayOffer({ ...ok, lastOfferAt: ok.now - OFFER_GAP_MS })).toBe(true);
    // A clock that went backwards does not lock offers for ever.
    expect(mayOffer({ ...ok, lastOfferAt: ok.now + 5_000 })).toBe(true);
  });

  const moments = (over: Partial<OfferMoments> = {}): OfferMoments => ({
    threads: 3,
    notebooks: 1,
    privateOpen: false,
    ready: true,
    ...over,
  });

  it('makes each offer when its moment comes, and not before', () => {
    expect(dueOffer(moments(), [], {}, {})).toBeNull();
    expect(dueOffer(moments({ threads: 0, notebooks: 0 }), [], {}, {})).toBe(OFFERS.start);
    expect(dueOffer(moments({ notebooks: 2 }), [], {}, {})).toBe(OFFERS.sources);
    expect(dueOffer(moments({ privateOpen: true }), [], {}, {})).toBe(OFFERS.private);
    expect(dueOffer(moments({ threads: 0, notebooks: 0, ready: false }), [], {}, {})).toBeNull();
  });

  it('makes each only once, and not for a tour already taken', () => {
    const two = moments({ notebooks: 2 });
    expect(dueOffer(two, [offerId('sources')], {}, {})).toBeNull();
    const priv = moments({ privateOpen: true });
    expect(dueOffer(priv, [], {}, { 'private-notebooks': 'done' })).toBeNull();
    expect(dueOffer(priv, [], {}, { 'private-notebooks': 'skipped' })).toBeNull();
  });

  it('stays off for a kind that was turned off', () => {
    expect(dueOffer(moments({ notebooks: 2 }), [], { sources: true }, {})).toBeNull();
    expect(dueOffer(moments({ threads: 0, notebooks: 0 }), [], { start: true }, {})).toBeNull();
    // Another kind is not affected.
    expect(dueOffer(moments({ privateOpen: true }), [], { sources: true }, {})).toBe(OFFERS.private);
  });
});
