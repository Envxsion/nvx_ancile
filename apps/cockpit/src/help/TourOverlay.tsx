/**
 * ------------------------------------------------------------------
 *  Title    |  Tour overlay (the tour engine)
 *  Ref      |  H4 (spec W1-H4) · CX1 · ST1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Run a tour over the real screen: light the control a
 *           |  step is about (or several at once), say what it is for
 *           |  in a sentence, wait for the person to do it, and get
 *           |  out of the way. Never block: Skip and Stop are always
 *           |  there, and a step that waits offers Skip after 30
 *           |  seconds without a move.
 *  How      |  The spotlight is a rounded box at the target's rect
 *           |  whose enormous shadow is the scrim, so the control
 *           |  stays fully live underneath. Other places the step
 *           |  lights get a ring only. Rects are re-measured every
 *           |  frame, and the card is placed again when anything
 *           |  moves or the window changes size; it never covers a
 *           |  lit place or the approval gate (tourBox.ts).
 *           |  Before a step shows, the overlay goes to the screen it
 *           |  needs (tourPlace.ts), waits for the target, and passes
 *           |  over a step whose branch does not hold (tourFacts.ts)
 *           |  or whose state is already true. A step whose target
 *           |  is gone is skipped with one line, or the tour carries
 *           |  on in another tour. While an approval is waiting the
 *           |  tour pauses and the gate wins; it resumes after.
 *           |  Stop keeps the place (help store `progress`), so Help
 *           |  and the palette can offer to carry on.
 *  Note     |  This file, with the tours and the offer watcher, is
 *           |  one lazy chunk: the first download carries none of it.
 * ------------------------------------------------------------------
 */

import { spring } from '@nvx/aperture';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { AnimatePresence, m as motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFlows } from '../flows/api';
import { useNotebooks, useThreads } from '../lib/data';
import { scrollBehavior, useReducedMotion } from '../lib/motion';
import { gilt, useProGilt } from '../pro/gilt';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { useGuideVersion } from './guideVersion';
import { OfferWatcher } from './OfferWatcher';
import { useProGuideFeed } from './proGuideFeed';
import { useHelp } from './store';
import { TourCardBody, TourPausedNote } from './TourCardBody';
import { type Box, placeCard } from './tourBox';
import { canDo, DOERS } from './tourDoers';
import { holds, nextShown, passOver } from './tourFacts';
import {
  onPlace as isOnPlace,
  listPending,
  NEED_LABEL,
  type PlaceLists,
  paramOf,
  pickFor,
  placeOf,
  tourSelector,
} from './tourPlace';
import { TOURS, type Tour } from './tours';
import { useTourFacts } from './useTourFacts';

type Rect = Box;
const PAD = 6;
const CARD_W = 320;
/** How long a step waits for its target after arriving before it says it is missing. */
export const TARGET_WAIT_MS = 4_000;
/** A step that waits offers Skip after this long without a move. */
export const IDLE_MS = 30_000;
/** A target that was drawn and then vanished for this long is gone. */
export const GONE_MS = 1_200;
/** How long the lists get to arrive before "no model yet" is taken as true. */
const READY_WAIT_MS = 3_000;
const GENERAL_ABSENT = 'This part is not on this screen. Carry on, or come back to it later.';

function find(target: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(tourSelector(target));
}

type Phase = { key: string; state: 'going' | 'shown' | 'missing'; why?: string };

export function TourOverlay() {
  const tour = useHelp((s) => s.tour);
  // Pro's tours join the list when its guide is merged (help/guideState.ts): draw again then.
  useProGuideFeed();
  useGuideVersion();
  const def = tour ? TOURS[tour.id] : undefined;
  return (
    <>
      <OfferWatcher />
      <AnimatePresence>
        {def && tour ? <ActiveTour key={def.id} def={def} index={tour.step} /> : null}
      </AnimatePresence>
    </>
  );
}

function ActiveTour({ def, index }: { def: Tour; index: number }) {
  const pro = useProGilt();
  const stepTour = useHelp((s) => s.stepTour);
  const endTour = useHelp((s) => s.endTour);
  const stopTour = useHelp((s) => s.stopTour);
  const experience = useHelp((s) => s.experience);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const reduced = useReducedMotion();
  const step = def.steps[index];
  const stepKey = `${def.id}:${index}`;
  const [rects, setRects] = useState<(Rect | null)[]>([]);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(160);
  const [, resized] = useState(0);
  const [phase, setPhase] = useState<Phase>({ key: stepKey, state: 'going' });
  const current: Phase = phase.key === stepKey ? phase : { key: stepKey, state: 'going' };
  const [idle, setIdle] = useState<string | null>(null);

  const nb = useNotebooks();
  const th = useThreads();
  const fl = useFlows();
  const lists: PlaceLists = {
    notebooks: nb.data ?? (nb.isError ? [] : undefined),
    threads: th.data ?? (th.isError ? [] : undefined),
    flows: fl.data ?? (fl.isError ? [] : undefined),
  };

  // What is true now. If the lists never come, the tour goes on after a moment rather than wait for ever.
  const known = useTourFacts();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setGaveUp(true), READY_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);
  const facts = gaveUp ? { ...known, ready: true } : known;
  const paused = facts.approvals > 0;
  const reason = step && facts.ready ? passOver(step, facts) : null;

  // The window's size changed: the card is placed again.
  useEffect(() => {
    const on = () => resized((n) => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  const last = nextShown(def.steps, index + 1, facts) >= def.steps.length;
  const finish = () => {
    endTour('done');
    notify({
      level: 'success',
      title: `${def.title}: done`,
      body: 'Find every tour again in the guide (G H).',
    });
  };
  const advance = () => {
    const to = nextShown(def.steps, index + 1, facts);
    if (to >= def.steps.length) finish();
    else stepTour(to - index);
  };
  // Handlers armed once per step call the latest of these.
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  // A step whose branch does not hold, or whose state is already true, is passed over without showing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: advance is read through its ref
  useEffect(() => {
    if (reason && !paused) advanceRef.current();
  }, [reason, stepKey, paused]);

  const place = placeOf(def, index);
  const onPlace = !place || isOnPlace(place, pathname);
  // A step that names a row of Settings opens the page at that row, even when it is on the page already,
  // so the section that holds the row is open when the step lights it.
  const asksRow = !!(step?.at ?? (index === 0 ? def.start : null))?.hash;
  const need = place?.needs;
  const pending = !onPlace && !!need && listPending(need, lists);
  const pick = !onPlace && need && !pending ? pickFor(need, lists) : null;
  const hold = !!reason || paused || !facts.ready;

  // The target is gone: pass over the step with one line, or carry on in another tour. Otherwise say so.
  const goneRef = useRef<() => void>(() => undefined);
  goneRef.current = () => {
    if (!step) return;
    if (step.gone === 'skip') {
      notify({ level: 'info', title: `Skipped: ${step.title}`, body: 'It is not available here.' });
      advance();
    } else if (step.gone) {
      notify({ level: 'info', title: `${def.title}: carrying on elsewhere`, body: 'This part is not here.' });
      useHelp.getState().startTour(step.gone.tour);
    } else setPhase({ key: stepKey, state: 'missing', why: step.absent ?? GENERAL_ABSENT });
  };

  // 1. Go where the step happens. With nothing to open there, say so.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (hold || !place || pending || (onPlace && !asksRow)) return;
    if (need && !pick) {
      setPhase({
        key: stepKey,
        state: 'missing',
        why: step?.absent ?? `This step needs ${NEED_LABEL[need]}, and there is none yet.`,
      });
      return;
    }
    if (sent.current === stepKey) return;
    sent.current = stepKey;
    const param = paramOf(place.route);
    void navigate(
      place.exact
        ? ({ to: place.exact, ...(place.hash && { hash: place.hash }) } as never)
        : param && pick
          ? ({ to: place.route, params: { [param]: pick } } as never)
          : ({ to: place.route } as never),
    );
  }, [hold, place, onPlace, asksRow, pending, need, pick, stepKey, step, navigate]);

  // 2. On the right screen: open the sidebar or panel if the target lives there, then wait for the target to
  //    draw. Only then does the step show.
  useEffect(() => {
    if (hold || !step || !onPlace) return;
    if (!step.target) {
      setPhase({ key: stepKey, state: 'shown' });
      return;
    }
    const ui = useUi.getState();
    if (step.reveal === 'rail' && !ui.railOpen) ui.toggleRail();
    if (step.reveal === 'drawer' && !ui.drawerOpen) ui.toggleDrawer();
    if (step.tab && (!ui.drawerOpen || ui.drawerTab !== step.tab)) ui.openDrawer(step.tab);
    const target = step.target;
    const started = Date.now();
    let timer = 0;
    const look = () => {
      const el = find(target);
      if (el) {
        el.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
        setPhase({ key: stepKey, state: 'shown' });
      } else if (Date.now() - started > TARGET_WAIT_MS) goneRef.current();
      else timer = window.setTimeout(look, 100);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [hold, step, onPlace, stepKey]);

  // Follow the targets every frame: layouts move (rails slide, panels open). One that was drawn and then goes
  // for a moment is gone.
  useEffect(() => {
    const targets = step?.target ? [step.target, ...(step.also ?? [])] : [];
    if (hold || !targets.length || current.state !== 'shown') {
      setRects([]);
      return;
    }
    let raf = 0;
    let missingSince = 0;
    const tick = () => {
      const next = targets.map((t) => {
        const el = find(t);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      });
      setRects((r) =>
        r.length === next.length &&
        r.every((a, i) => {
          const b = next[i];
          return a && b ? a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h : a === b;
        })
          ? r
          : next,
      );
      if (next[0]) missingSince = 0;
      else if (!missingSince) missingSince = Date.now();
      else if (Date.now() - missingSince > GONE_MS) {
        goneRef.current();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [hold, step, current.state]);

  // Only a changed height is set: an unchanged one would still queue a render
  // while another update is pending (the licence query), and loop.
  useLayoutEffect(() => {
    const h = cardRef.current?.offsetHeight;
    if (h !== undefined && h !== cardH) setCardH(h);
  });

  // Doing the thing moves the tour on.
  useEffect(() => {
    if (hold || !step?.waitFor || current.state === 'going') return;
    const name = `ancile:tour:${step.waitFor}`;
    const on = () => setTimeout(() => advanceRef.current(), 450);
    window.addEventListener(name, on);
    return () => window.removeEventListener(name, on);
  }, [hold, step, current.state]);

  // A state the step waits for: it moves on when it comes true (or was true when the step arrived).
  const untilMet = !!step?.until && holds(step.until, facts);
  useEffect(() => {
    if (hold || !untilMet || current.state === 'going') return;
    const t = window.setTimeout(() => advanceRef.current(), 450);
    return () => window.clearTimeout(t);
  }, [hold, untilMet, current.state]);

  // 30 seconds without a move on a step that waits: say Skip is fine. Any key or press starts the count again.
  const waits = !!(step?.waitFor || step?.until);
  useEffect(() => {
    if (hold || !waits || current.state !== 'shown') return;
    let t = 0;
    const arm = () => {
      window.clearTimeout(t);
      setIdle((k) => (k === stepKey ? null : k));
      t = window.setTimeout(() => setIdle(stepKey), IDLE_MS);
    };
    arm();
    window.addEventListener('keydown', arm, true);
    window.addEventListener('pointerdown', arm, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', arm, true);
      window.removeEventListener('pointerdown', arm, true);
    };
  }, [hold, waits, current.state, stepKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopTour();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stopTour]);

  const onDo = () => {
    const d = step?.doIt;
    const run = d && DOERS[d.action];
    if (!d || !run) return;
    const undo = run({ go: (to) => void navigate({ to } as never), here: pathname, to: d.to });
    notify({ level: 'info', title: `Done: ${step?.title ?? ''}`, ...(undo && { undo }) });
  };

  if (paused)
    return (
      <div className="tour" data-phase="paused">
        <TourPausedNote />
      </div>
    );
  // Still on the way: nothing floats over the screen being left.
  if (!step || hold || current.state === 'going') return null;

  const found = rects.filter((r): r is Rect => !!r);
  const primary = rects[0] ?? null;
  const gate = document.querySelector('.approval')?.getBoundingClientRect();
  const pos = placeCard({
    targets: current.state === 'shown' ? found : [],
    side: step.placement,
    w: Math.min(CARD_W, window.innerWidth - 16),
    h: cardH,
    vw: window.innerWidth,
    vh: window.innerHeight,
    ...(gate && { avoid: [{ x: gate.x, y: gate.y, w: gate.width, h: gate.height }] }),
  });
  const shown = def.steps.filter((s) => !passOver(s, facts));
  const here = Math.max(0, shown.indexOf(step));
  const before = def.steps.findLastIndex((s, i) => i < index && !passOver(s, facts));
  const askExperience =
    experience === null &&
    def.steps.some((s) => s.when?.some((c) => c === 'beginner' || c === 'experienced')) &&
    nextShown(def.steps, 0, facts) === index;

  return (
    <div className="tour" data-phase={current.state}>
      {primary ? (
        <motion.div
          className={`tour__spot${gilt(pro.full, 'pro-gilt-tour')}`}
          // PX3: a step that waits for you to act leaves the screen sharp and live; only a ring marks the target.
          data-open={step.waitFor || step.until ? '' : undefined}
          aria-hidden="true"
          initial={false}
          animate={{
            left: primary.x - PAD,
            top: primary.y - PAD,
            width: primary.w + PAD * 2,
            height: primary.h + PAD * 2,
          }}
          transition={spring.smooth}
        />
      ) : (
        <div className="tour__scrim" aria-hidden="true" />
      )}
      {rects.slice(1).map((r, i) =>
        r ? (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: positions of the step's extra places
            key={i}
            className={`tour__spot tour__spot--ring${gilt(pro.full, 'pro-gilt-tour')}`}
            aria-hidden="true"
            style={{ left: r.x - PAD, top: r.y - PAD, width: r.w + PAD * 2, height: r.h + PAD * 2 }}
          />
        ) : null,
      )}
      <motion.div
        ref={cardRef}
        className="tour__card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1, left: pos.left, top: pos.top }}
        exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.14 } }}
        transition={spring.smooth}
        key={stepKey}
      >
        <TourCardBody
          tourTitle={def.title}
          index={here}
          total={shown.length}
          title={step.title}
          body={step.body}
          clip={step.clip}
          reduced={reduced}
          waits={waits}
          last={last}
          canDo={canDo(step.doIt?.action)}
          missing={current.state === 'missing' ? (current.why ?? GENERAL_ABSENT) : undefined}
          idle={idle === stepKey}
          ask={askExperience ? (e) => useHelp.getState().setExperience(e) : undefined}
          onDo={onDo}
          onNext={advance}
          onBack={before >= 0 ? () => stepTour(before - index) : undefined}
          onStop={stopTour}
        />
      </motion.div>
    </div>
  );
}
