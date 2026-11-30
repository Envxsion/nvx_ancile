/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: motion intents
 *  Ref      |  D11, DX4 · docs/motion.md · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every motion intent, as each world draws it: what it
 *           |  means, what you see, how long it takes and on what
 *           |  physics, its Reduced motion and Still forms, and a
 *           |  swatch that plays it. Beside them the helpers later
 *           |  builds use: the four-beat stagger, the hand-off path
 *           |  round other tiles, the pearled ring of the mark, the
 *           |  number ticker, running ink and a tile to pick up.
 *  How      |  One board per state. The world is the gallery's (both
 *           |  are run); `meta.variants` runs every state again in
 *           |  Performance and Beautiful. Reduced and Still states
 *           |  resolve the intents in that form. Playing presses
 *           |  Play all, so the check runs while things move: every
 *           |  move is transform and opacity only and must never
 *           |  change the layout.
 * ------------------------------------------------------------------
 */

import {
  AncileMark,
  Button,
  handoffPath,
  INTENT_NAMES,
  INTENTS,
  type IntentName,
  type MotionContext,
  type MotionForm,
  NumberTicker,
  playIntent,
  type ResolvedIntent,
  resolveIntent,
  runningInk,
  Slab,
  staggerPlan,
  useLiftDrag,
  useMotionContext,
} from '@nvx/aperture';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';

const NA = 'Motion intents are how things move: they make no request, so there is no';

const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: 12,
  minWidth: 0,
};
const heading: CSSProperties = {
  margin: '16px 0 8px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};
const meta: CSSProperties = { fontSize: 'var(--t-meta)', color: 'var(--mute)', overflowWrap: 'anywhere' };
const small: CSSProperties = { fontSize: 'var(--t-small)', overflowWrap: 'anywhere', minWidth: 0 };

const physics = (r: ResolvedIntent) =>
  r.ms === 0
    ? 'Instant'
    : r.spring
      ? `${r.ms} ms, spring ${r.spring.ratio < 1 ? `ratio ${r.spring.ratio}` : 'no overshoot'}`
      : `${r.ms} ms, ${r.moves ? 'curve' : 'fade'}`;

/** One intent: what it means, what you see here, its numbers, and a swatch that plays it. */
function IntentCard({ name, ctx, play }: { name: IntentName; ctx: MotionContext; play: number }) {
  const spec = INTENTS[name];
  const r = resolveIntent(name, ctx);
  const swatch = useRef<HTMLDivElement>(null);
  const run = () => {
    if (swatch.current) playIntent(swatch.current, name, {}, { ctx });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: play is the signal to run it again
  useEffect(() => {
    if (play > 0) run();
  }, [play]);
  return (
    <Slab faceProps={{ role: 'group', 'aria-label': spec.label }}>
      <div style={{ padding: 10, display: 'grid', gap: 6, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <strong style={{ ...small, flex: '1 1 auto' }}>{spec.label}</strong>
          <Button onClick={run} data-demo={`play-${name}`}>
            Play {spec.label.toLowerCase()}
          </Button>
        </div>
        <span style={meta} data-text="meta">
          {spec.means}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div
            ref={swatch}
            aria-hidden="true"
            style={{
              flex: '0 0 auto',
              width: 44,
              height: 28,
              borderRadius: 'var(--r-sm)',
              background: 'var(--signal)',
              opacity: 0.85,
            }}
          />
          <span style={small}>{r.look}</span>
        </div>
        <span style={meta} data-text="meta">
          {physics(r)} · keeps {r.channels.length ? r.channels.join(', ') : 'nothing that moves'}
        </span>
      </div>
    </Slab>
  );
}

/** The four-beat stagger: four rows a beat apart, the rest together. */
function Stagger({ ctx, play }: { ctx: MotionContext; play: number }) {
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const n = 8;
  const plan = useMemo(() => staggerPlan(n, ctx), [ctx]);
  useEffect(() => {
    if (play === 0) return;
    rows.current.forEach((el, i) => {
      const m = plan.rows(i);
      if (!el || m.kind === 'none') return;
      playIntent(el, 'arrive', m.kind === 'arrive' ? {} : { from: { x: 0, y: 0, opacity: 0 } }, {
        ctx,
        delay: m.delay,
      });
    });
  }, [play, plan, ctx]);
  return (
    <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
      <span style={meta} data-text="meta">
        {plan.beatMs
          ? `A beat of ${plan.beatMs} ms; all landed by ${plan.totalMs} ms`
          : `One fade, ${plan.totalMs} ms`}
      </span>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
        {Array.from({ length: n }, (_, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of eight
            key={i}
            ref={(el) => {
              rows.current[i] = el;
            }}
            style={{ ...small, padding: '2px 8px', borderRadius: 'var(--r-xs)', background: 'var(--chalk)' }}
          >
            Row {i + 1} {plan.rows(i).kind === 'arrive' ? `· beat ${i + 1}` : '· with the rest'}
          </li>
        ))}
      </ul>
    </div>
  );
}

const W = 300;
const H = 150;
const FROM = { left: 210, top: 50, width: 70, height: 46 };
const TO = { left: 16, top: 56, width: 70, height: 46 };
const WALL = { left: 120, top: 30, width: 46, height: 90 };
const PATH = handoffPath(FROM, TO, [WALL], { clearance: 10 });

/** Two tiles and a third in the way: the hand-off leaves the side facing its target and routes round. */
function Handoff({ ctx, play }: { ctx: MotionContext; play: number }) {
  const trace = useRef<SVGPathElement>(null);
  const r = resolveIntent('handoff', ctx);
  useEffect(() => {
    const el = trace.current;
    if (!el || play === 0 || typeof el.animate !== 'function' || r.ms === 0) return;
    // The trace draws itself in along the path (a dash offset is paint, not layout).
    el.animate([{ strokeDashoffset: PATH.length }, { strokeDashoffset: 0 }], {
      duration: r.form === 'full' ? r.ms : 1,
      easing: `cubic-bezier(${r.ease.join(', ')})`,
    });
  }, [play, r]);
  const rect = (b: typeof FROM, label: string) => (
    <g>
      <rect
        x={b.left}
        y={b.top}
        width={b.width}
        height={b.height}
        rx={6}
        fill="var(--lift-3)"
        stroke="var(--edge-2)"
      />
      <text x={b.left + 8} y={b.top + 27} fontSize={13} fill="var(--ink-2)">
        {label}
      </text>
    </g>
  );
  return (
    <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Work passes from the right tile to the left one, round the tile between them, leaving from its ${PATH.from} side`}
        style={{ width: '100%', maxWidth: W, height: 'auto' }}
      >
        {rect(TO, 'Writer')}
        {rect(WALL, '')}
        {rect(FROM, 'Research')}
        <path
          ref={trace}
          d={PATH.d}
          fill="none"
          stroke="var(--signal)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={PATH.length}
        />
      </svg>
      <span style={meta} data-text="meta">
        Leaves {PATH.from}, enters {PATH.to}, {Math.round(PATH.length)} px, {physics(r)}
      </span>
    </div>
  );
}

/** The mark's pearled ring at rest, after one step and two: it grows a pearl at a time and never closes. */
function Pearls() {
  // The real mark (LG1), not a copy of it: the ring holds the length the steps have reached.
  const ring = (steps: number, label: string) => (
    <figure style={{ margin: 0, display: 'grid', justifyItems: 'center', gap: 4 }}>
      <span role="img" aria-label={label}>
        <AncileMark size={56} state={steps === 0 ? 'idle' : 'thinking'} steps={steps} />
      </span>
      <figcaption style={meta} data-text="meta">
        {label}
      </figcaption>
    </figure>
  );
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
      {ring(0, 'At rest')}
      {ring(1, 'One step')}
      {ring(2, 'Two steps, still open')}
    </div>
  );
}

/** A tile to pick up: click and hold, then drag. It lands back where it was. */
function Carry({ ctx }: { ctx: MotionContext }) {
  const ref = useRef<HTMLDivElement>(null);
  useLiftDrag(ref, { ctx: () => ctx });
  return (
    <div ref={ref} style={{ touchAction: 'none', maxWidth: 220 }}>
      <Slab faceProps={{ role: 'group', 'aria-label': 'A tile you can pick up' }}>
        <div style={{ padding: 10, ...small }}>Hold, then drag me</div>
      </Slab>
    </div>
  );
}

const ANSWER = 'Everest is 8,848.86 m tall, so 8,849 m partly holds: it rounds the surveyed height.';

/** Running ink: the answer arrives as one running line. */
function Ink({ ctx, play }: { ctx: MotionContext; play: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [text, setText] = useState(ANSWER);
  useEffect(() => {
    const el = ref.current;
    if (!el || play === 0) return;
    setText('');
    const ink = runningInk(el, { ctx: () => ctx });
    const words = ANSWER.split(' ');
    let i = 0;
    const t = setInterval(() => {
      i++;
      setText(words.slice(0, i).join(' '));
      if (i >= words.length) {
        clearInterval(t);
        ink.finish();
      }
    }, 60);
    return () => {
      clearInterval(t);
      ink.destroy();
      setText(ANSWER);
    };
  }, [play, ctx]);
  return (
    <p ref={ref} style={{ ...small, margin: 0, minHeight: '2.6em' }}>
      {text}
    </p>
  );
}

function Board({ form }: { form?: MotionForm }) {
  const live = useMotionContext();
  const ctx = useMemo<MotionContext>(() => (form ? { ...live, motion: form } : live), [live, form]);
  const [play, setPlay] = useState(0);
  const [cost, setCost] = useState(0.42);
  const playAll = () => {
    setPlay((n) => n + 1);
    setCost((c) => +(c + 1.37).toFixed(2));
  };
  return (
    <div
      data-scrollable
      role="region"
      aria-label="Motion intents"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
      tabIndex={0}
      style={{ padding: 8, minWidth: 0, height: '100%', overflowY: 'auto' }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <Button variant="primary" onClick={playAll} data-demo="play-all">
          Play all
        </Button>
        <span style={meta} data-text="meta">
          {ctx.world === 'day' ? 'Day' : 'Night'} ·{' '}
          {ctx.motion === 'full' ? 'Full motion' : ctx.motion === 'reduced' ? 'Reduced motion' : 'Still'} ·{' '}
          {ctx.fidelity[0]?.toUpperCase()}
          {ctx.fidelity.slice(1)}
        </span>
      </div>

      <h3 style={heading}>Intents</h3>
      <div style={grid}>
        {INTENT_NAMES.map((n) => (
          <IntentCard key={n} name={n} ctx={ctx} play={play} />
        ))}
      </div>

      <h3 style={heading}>Lists: the four-beat stagger</h3>
      <Stagger ctx={ctx} play={play} />

      <h3 style={heading}>Hand off</h3>
      <Handoff ctx={ctx} play={play} />

      <h3 style={heading}>The mark at work</h3>
      <Pearls />

      <h3 style={heading}>Numbers</h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <NumberTicker value={cost} format={(v) => `$${v.toFixed(2)}`} style={{ fontSize: 'var(--t-body)' }} />
        <span style={meta} data-text="meta">
          spent on this thread
        </span>
      </div>

      <h3 style={heading}>Answers: running ink</h3>
      <Ink ctx={ctx} play={play} />

      <h3 style={heading}>Lift and settle</h3>
      <Carry ctx={ctx} />
    </div>
  );
}

const board = (form: MotionForm | undefined, play?: { do: 'click'; target: string }[]) => ({
  render: (_c: StoryCtx) => <Board form={form} />,
  ...(play ? { play: [...play, { do: 'wait' as const, ms: 90 }] } : {}),
});

export default defineStories({
  id: 'motion.intents',
  title: 'Motion intents',
  minTile: [260, 320],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'none',
    variants: ['performance', 'beautiful'],
  },
  states: {
    loading: na(`${NA} loading state.`),
    empty: na(`${NA} empty state.`),
    error: na(`${NA} error state.`),
    partial: na(`${NA} partial state.`),
    cancelled: na(`${NA} cancelled state.`),
    offline: na(`${NA} offline state.`),
    private: na(`${NA} private state: privacy changes the ground, not how things move.`),
    noKey: na(`${NA} key to be missing.`),
    overBudget: na(`${NA} budget to go over.`),
    modelUnavailable: na(`${NA} model to be unavailable.`),

    rest: board(undefined),
    reduced: board('reduced'),
    still: board('still'),
    playing: board(undefined, [{ do: 'click', target: '[data-demo="play-all"]' }]),
    playingReduced: board('reduced', [{ do: 'click', target: '[data-demo="play-all"]' }]),
    focus: { ...board(undefined), play: [{ do: 'focus', target: '[data-demo="play-arrive"]' }] },
  },
});
