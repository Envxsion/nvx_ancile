/**
 * ------------------------------------------------------------------
 *  Title    |  Running ink
 *  Ref      |  D11 (Stream) · DX1 §09, §15 · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Answers arrive as one running line, never a staggered
 *           |  reveal and never a blinking cursor. By Day new words
 *           |  come in as fresh ink and dry to full strength; by Night
 *           |  the newest words glow, then cool, and the tip of the
 *           |  line carries a small light.
 *  How      |  runningInk(container) watches how much text the
 *           |  container holds. Whatever arrived since the last look
 *           |  is a chunk, painted with the CSS Custom Highlight API
 *           |  (::highlight(ink-new), ink-warm, ink-tip in prefs.css),
 *           |  so it works over any renderer (markdown, a terminal)
 *           |  without touching its DOM. A chunk is new for one
 *           |  Stream time, warm for two more, then plain: it cools in
 *           |  steps, so nothing is repainted between them and no
 *           |  frame loop runs. Every live instance shares the three
 *           |  highlights.
 *  Note     |  Reduced motion: new words are fresh (lighter) for the
 *           |  short fade time and nothing glows. Still, or a browser
 *           |  without highlights: words simply appear. Fidelity
 *           |  without light (Performance, or the governor's lite
 *           |  step) keeps the fresh ink and drops the glow and tip.
 * ------------------------------------------------------------------
 */

import { type MotionContext, readMotionContext } from './context';
import { resolveIntent } from './resolve';

export type InkTier = 'ink-new' | 'ink-warm' | 'ink-tip';
export const INK_TIERS: readonly InkTier[] = ['ink-new', 'ink-warm', 'ink-tip'];

export interface InkHost {
  now(): number;
  setTimer(cb: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export interface InkChunk {
  start: number;
  end: number;
  at: number;
}

export interface InkPlan {
  /** How long a chunk is new, then warm, in ms; 0 for none. */
  newMs: number;
  warmMs: number;
  /** The tip of the line carries a light (Night, with light drawn). */
  tip: boolean;
  /** New words glow (light drawn) rather than only coming in fresh. */
  glow: boolean;
}

/** How running ink is drawn here. Pure. */
export function inkPlan(ctx: MotionContext): InkPlan {
  const r = resolveIntent('stream', ctx);
  if (r.ms === 0) return { newMs: 0, warmMs: 0, tip: false, glow: false };
  if (r.form !== 'full') return { newMs: r.ms, warmMs: 0, tip: false, glow: false };
  const glow = r.light !== 'none';
  return { newMs: r.ms, warmMs: r.ms * 2, tip: glow && ctx.world === 'night', glow };
}

/** Which tier a chunk is in, `age` ms after it arrived; null once it has cooled. */
export function tierOf(age: number, plan: InkPlan): 'ink-new' | 'ink-warm' | null {
  if (age < plan.newMs) return 'ink-new';
  if (age < plan.newMs + plan.warmMs) return 'ink-warm';
  return null;
}

/** The text a container holds, as one run of characters across its text nodes. */
function textNodes(root: Node): Text[] {
  const out: Text[] = [];
  const walk = root.ownerDocument?.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  if (!walk) return out;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

function rangeOf(root: Node, start: number, end: number): Range | null {
  const doc = root.ownerDocument;
  if (!doc || end <= start) return null;
  const nodes = textNodes(root);
  let at = 0;
  const r = doc.createRange();
  let started = false;
  for (const n of nodes) {
    const len = n.data.length;
    if (!started && start <= at + len) {
      r.setStart(n, Math.max(0, start - at));
      started = true;
    }
    if (started && end <= at + len) {
      r.setEnd(n, Math.max(0, end - at));
      return r;
    }
    at += len;
  }
  const last = nodes[nodes.length - 1];
  if (!started || !last) return null;
  r.setEnd(last, last.data.length);
  return r;
}

const textLength = (root: Node) => textNodes(root).reduce((n, t) => n + t.data.length, 0);

// ---- The shared highlights -----------------------------------------------------------------------------------

interface Live {
  root: HTMLElement;
  chunks: InkChunk[];
  plan: InkPlan;
}
const live = new Set<Live>();

type HighlightCtor = new (...ranges: Range[]) => unknown;
const registry = (): { set(n: string, h: unknown): void; delete(n: string): void } | null => {
  const g = globalThis as unknown as { CSS?: { highlights?: unknown }; Highlight?: HighlightCtor };
  return g.CSS?.highlights && typeof g.Highlight === 'function'
    ? (g.CSS.highlights as { set(n: string, h: unknown): void; delete(n: string): void })
    : null;
};

/** Is running ink drawn in this browser? Without the highlight API words simply appear. */
export const inkSupported = (): boolean => registry() !== null;

function paint(now: number) {
  const reg = registry();
  if (!reg) return;
  const Ctor = (globalThis as unknown as { Highlight: HighlightCtor }).Highlight;
  const byTier: Record<InkTier, Range[]> = { 'ink-new': [], 'ink-warm': [], 'ink-tip': [] };
  for (const l of live) {
    for (const c of l.chunks) {
      const tier = tierOf(now - c.at, l.plan);
      if (!tier) continue;
      const r = rangeOf(l.root, c.start, c.end);
      if (r) byTier[tier].push(r);
    }
    const last = l.chunks[l.chunks.length - 1];
    if (l.plan.tip && last && tierOf(now - last.at, l.plan) === 'ink-new') {
      const r = rangeOf(l.root, Math.max(last.start, last.end - 1), last.end);
      if (r) byTier['ink-tip'].push(r);
    }
  }
  for (const t of INK_TIERS) {
    if (byTier[t].length) reg.set(t, new Ctor(...byTier[t]));
    else reg.delete(t);
  }
}

export interface RunningInk {
  /** Look for text that arrived; call it after each append (or let `observe` do it). */
  update(): void;
  /** The answer is complete: whatever is still warm cools on its own; nothing new is inked. */
  finish(): void;
  destroy(): void;
}

const pageHost = (): InkHost => ({
  now: () => performance.now(),
  setTimer: (cb, ms) => setTimeout(cb, ms) as unknown as number,
  clearTimer: (id) => clearTimeout(id),
});

/**
 * Running ink on a container whose text grows. `observe` (default true) watches it for new text by itself; the
 * text already there when it starts is never inked.
 */
export function runningInk(
  root: HTMLElement,
  opts: { ctx?: () => MotionContext; host?: InkHost; observe?: boolean } = {},
): RunningInk {
  const host = opts.host ?? pageHost();
  const ctx = () => (opts.ctx ? opts.ctx() : readMotionContext(root.ownerDocument.documentElement));
  const me: Live = { root, chunks: [], plan: inkPlan(ctx()) };
  let seen = textLength(root);
  let timer = 0;
  let done = false;
  live.add(me);

  // Repaint only when a chunk moves to its next tier: no frame loop, nothing at rest.
  const wake = () => {
    host.clearTimer(timer);
    timer = 0;
    const now = host.now();
    me.chunks = me.chunks.filter((c) => tierOf(now - c.at, me.plan) !== null);
    paint(now);
    const next = me.chunks
      .map((c) => {
        const age = now - c.at;
        return age < me.plan.newMs ? me.plan.newMs - age : me.plan.newMs + me.plan.warmMs - age;
      })
      .filter((ms) => ms > 0);
    if (next.length) timer = host.setTimer(wake, Math.min(...next) + 1);
  };

  const update = () => {
    if (done) return;
    const total = textLength(root);
    if (total < seen) seen = total;
    if (total === seen) return;
    me.plan = inkPlan(ctx());
    if (me.plan.newMs > 0) me.chunks.push({ start: seen, end: total, at: host.now() });
    seen = total;
    wake();
  };

  const observer =
    opts.observe !== false && typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
  observer?.observe(root, { childList: true, subtree: true, characterData: true });

  return {
    update,
    finish() {
      done = true;
      observer?.disconnect();
    },
    destroy() {
      done = true;
      observer?.disconnect();
      host.clearTimer(timer);
      live.delete(me);
      paint(host.now());
    },
  };
}
