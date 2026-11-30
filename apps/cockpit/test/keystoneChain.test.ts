/**
 * K4a, items 2 to 4, through the real grammar and the real chain machine: `a › b` is read into steps, the
 * preview names the rung that decides each and what it asks, steps run one at a time with each result feeding
 * the next, a step that asks (a second Enter, a hold, a typed name) pauses the chain there, a step whose saved
 * action changed after the preview asks again, and a yes answers the newest question that was shown, never a
 * newer one.
 */
import type { KeystoneFrictionMap } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { type ChainDeps, ChainRun, type ChainStep, type Output, parseChain } from '../src/keystone/chain';
import { HOLD_MS } from '../src/keystone/friction';
import { describeStep } from '../src/keystone/steps';

const ctx = {
  notebooks: [{ id: 'nb_r', title: 'Research' }],
  threads: [{ id: 't1', title: 'Drift notes' }],
  thread: { id: 't1', title: 'Drift notes' },
  verbs: [
    { id: 'pin', label: 'Pin this thread' },
    { id: 'your-weekly', label: 'Weekly clear-out', meta: '2 steps: Archive this thread, then Pin' },
  ],
};

const FOUND: Output = {
  threads: [
    { id: 't1', title: 'Drift notes' },
    { id: 't2', title: 'More drift' },
  ],
};

/** Deps over a mutable friction map and saved-action text, with every step's run recorded. */
function world(friction: KeystoneFrictionMap = {}, saved: Record<string, string> = {}) {
  const ran: { step: number; input: Output }[] = [];
  const undone: number[] = [];
  const state = { friction, saved };
  const deps: ChainDeps = {
    friction: () => state.friction,
    saved: (s) => (s.kind === 'verb' ? state.saved[s.id] : undefined),
    exec: async (step, input, i) => {
      ran.push({ step: i, input });
      return {
        output: step.kind === 'plan' && step.plan.steps[0]?.do === 'search' ? FOUND : { done: true },
        undo: () => void undone.push(i),
      };
    },
  };
  return { deps, ran, undone, state };
}

const chainOf = (text: string): ChainStep[] => {
  const p = parseChain(text, ctx);
  if (!p || p.problem) throw new Error(`not a chain: ${text}`);
  return p.steps;
};

describe('reading a chain', () => {
  it('reads "threads about drift › export as Markdown" as two steps', () => {
    const p = parseChain('threads about drift › export as Markdown', ctx);
    expect(p?.problem).toBeUndefined();
    expect(p?.steps.map((s) => s.kind)).toEqual(['plan', 'export']);
    const first = p?.steps[0];
    expect(first?.kind === 'plan' && first.plan.steps[0]).toMatchObject({ do: 'search', what: 'threads' });
  });

  it('takes a plain > between spaces as the same arrow, and reads a saved command by its name', () => {
    const p = parseChain('find threads about drift > weekly clear-out', ctx);
    expect(p?.steps.map((s) => s.kind)).toEqual(['plan', 'verb']);
    expect(p?.steps[1]).toMatchObject({ kind: 'verb', id: 'your-weekly' });
  });

  it('is not a chain when there is one part, or when the arrow is part of a sum', () => {
    expect(parseChain('threads about drift', ctx)).toBeNull();
    expect(parseChain('5 > 3', ctx)).toBeNull();
  });

  it('names the part it could not read, and says which step', () => {
    const p = parseChain('threads about drift › frobnicate the widgets', ctx);
    expect(p?.problem).toMatchObject({ step: 2 });
    expect(p?.problem?.words).toMatch(/frobnicate the widgets/);
  });
});

describe('the preview', () => {
  it('lists each step with the rung that decides it and what it asks', () => {
    const steps = chainOf('threads about drift › archive this thread');
    const find = describeStep(steps[0] as ChainStep, 0, { friction: {} });
    expect(find).toMatchObject({ rung: 'person', asks: 'none', undo: 'none' });
    expect(find.rungWords).toMatch(/you/);
    const archive = describeStep(steps[1] as ChainStep, 1, { friction: {} });
    expect(archive).toMatchObject({ rung: 'person', asks: 'enter', undo: 'toast' });
    expect(archive.rungWords).toMatch(/second Enter/);
  });

  it('says a safety rule decides a step Keystone may not run', () => {
    const v = describeStep(
      { kind: 'verb', text: 'approve once', id: 'approve-once', label: 'Approve once' },
      0,
      { friction: {} },
    );
    expect(v).toMatchObject({ rung: 'floor' });
    expect(v.blocked).toMatch(/Settings/);
  });

  it('shows the friction a person chose', () => {
    const steps = chainOf('threads about drift › export as Markdown');
    const v = describeStep(steps[1] as ChainStep, 1, { friction: { export: 'type' } });
    expect(v).toMatchObject({ asks: 'type' });
    expect(v.rungWords).toMatch(/typing/);
  });
});

describe('running a chain', () => {
  it('runs one step at a time, each result feeding the next', async () => {
    const w = world();
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    await run.start();
    expect(run.state.phase).toBe('done');
    expect(w.ran.map((r) => r.step)).toEqual([0, 1]);
    expect(w.ran[1]?.input).toEqual(FOUND);
    expect(run.state.states).toEqual(['done', 'done']);
  });

  it('pauses at a step that would ask, and runs nothing after it until answered', async () => {
    const w = world();
    const run = new ChainRun(chainOf('threads about drift › archive this thread'), w.deps);
    await run.start();
    expect(run.state.phase).toBe('asking');
    expect(run.state.at).toBe(1);
    expect(w.ran.map((r) => r.step)).toEqual([0]);
    const q = run.state.pending.at(-1);
    expect(q).toMatchObject({ kind: 'enter', step: 1 });
    run.seen(q?.id ?? -1);
    expect(await run.answer(true)).toEqual({ ok: true });
    expect(w.ran.map((r) => r.step)).toEqual([0, 1]);
    expect(run.state.phase).toBe('done');
  });

  it('stops the chain when the person says no, and runs nothing more', async () => {
    const w = world();
    const run = new ChainRun(chainOf('threads about drift › archive this thread'), w.deps);
    await run.start();
    run.seen(run.state.pending.at(-1)?.id ?? -1);
    await run.answer(false);
    expect(run.state.phase).toBe('stopped');
    expect(run.state.states).toEqual(['done', 'stopped']);
    expect(w.ran.map((r) => r.step)).toEqual([0]);
  });

  it('honours a hold: too short is refused, long enough runs', async () => {
    const w = world({ export: 'hold' });
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    await run.start();
    const q = run.state.pending.at(-1);
    expect(q).toMatchObject({ kind: 'hold' });
    run.seen(q?.id ?? -1);
    expect(await run.answer(true, { heldMs: HOLD_MS - 300 })).toMatchObject({ ok: false });
    expect(w.ran.map((r) => r.step)).toEqual([0]);
    expect(await run.answer(true, { heldMs: HOLD_MS + 50 })).toEqual({ ok: true });
    expect(w.ran.map((r) => r.step)).toEqual([0, 1]);
  });

  it('honours a typed name: another word is refused, its name runs', async () => {
    const w = world({ export: 'type' });
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    await run.start();
    const q = run.state.pending.at(-1);
    expect(q).toMatchObject({ kind: 'type', word: 'export as markdown' });
    run.seen(q?.id ?? -1);
    expect(await run.answer(true, { typed: 'delete' })).toMatchObject({ ok: false });
    expect(await run.answer(true, { typed: 'Export as Markdown' })).toEqual({ ok: true });
    expect(run.state.phase).toBe('done');
  });

  it('asks again when a step changed after the preview, before it asks for anything else', async () => {
    const w = world();
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    // The preview was built with no friction. Then the person marked Export.
    w.state.friction = { export: 'type' };
    await run.start();
    expect(run.state.phase).toBe('asking');
    const changed = run.state.pending.at(-1);
    expect(changed).toMatchObject({ kind: 'changed', step: 1, needs: 'type' });
    expect(changed?.words).toMatch(/changed since you saw it/);
    expect(changed?.words).toMatch(/Type “export as markdown”/);
    run.seen(changed?.id ?? -1);
    // One question: it says what changed and asks what the step now asks. A bare yes is not enough.
    expect(await run.answer(true)).toMatchObject({ ok: false });
    expect(w.ran.map((r) => r.step)).toEqual([0]);
    expect(await run.answer(true, { typed: 'export as markdown' })).toEqual({ ok: true });
    expect(w.ran.map((r) => r.step)).toEqual([0, 1]);
  });

  it('asks again when a saved command was edited after the preview', async () => {
    const w = world({}, { 'your-weekly': '2 steps: Archive this thread, then Pin' });
    const run = new ChainRun(chainOf('find threads about drift > weekly clear-out'), w.deps);
    w.state.saved['your-weekly'] = '3 steps: Archive this thread, then Delete, then Pin';
    await run.start();
    expect(run.state.pending.at(-1)).toMatchObject({ kind: 'changed', step: 1 });
    expect(run.state.pending.at(-1)?.words).toMatch(/3 steps/);
    expect(w.ran.map((r) => r.step)).toEqual([0]);
  });

  it('lets a yes answer the newest question it was shown, never a newer one', async () => {
    const w = world({ export: 'type' });
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    await run.start();
    // The first thing it asked (a typed name) is on screen.
    const first = run.state.pending.at(-1);
    run.seen(first?.id ?? -1);
    // Then the person's mark changes: a newer question is raised, but nothing has drawn it yet.
    w.state.friction = { export: 'hold' };
    run.refresh();
    const newer = run.state.pending.at(-1);
    expect(newer?.id).toBeGreaterThan(first?.id ?? 0);
    expect(newer?.seen).toBe(false);
    // The person types the name and says yes: it answers the one they saw.
    expect(await run.answer(true, { typed: 'export as markdown' })).toEqual({ ok: true });
    expect(first && run.state.pending.some((q) => q.id === first.id)).toBe(false);
    // The newer question is still waiting, and the step has not run.
    expect(newer && run.state.pending.some((q) => q.id === newer.id)).toBe(true);
    expect(w.ran.map((r) => r.step)).toEqual([0]);
    expect(run.state.phase).toBe('asking');
    // Only once it has been shown can it be answered, and its own proof is the one that counts.
    expect(await run.answer(true, { heldMs: HOLD_MS + 10 })).toMatchObject({ ok: false });
    run.seen(newer?.id ?? -1);
    expect(await run.answer(true, { heldMs: HOLD_MS + 10 })).toEqual({ ok: true });
    expect(w.ran.map((r) => r.step)).toEqual([0, 1]);
  });

  it('runs nothing more once it is halted, even while a step is in flight', async () => {
    const w = world();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => {
      release = r;
    });
    const exec = vi.fn(async (_s: ChainStep, _in: Output, i: number) => {
      if (i === 0) await slow;
      return { output: FOUND };
    });
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), { ...w.deps, exec });
    const going = run.start();
    run.halt('You stopped it.');
    release();
    await going;
    expect(exec).toHaveBeenCalledTimes(1);
    expect(run.state.phase).toBe('stopped');
    expect(run.state.stoppedBecause).toBe('You stopped it.');
  });

  it('gives each step an Undo, newest first, where the step has one', async () => {
    const w = world();
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), w.deps);
    await run.start();
    run.undo();
    expect(w.undone).toEqual([1, 0]);
  });

  it('stops with the reason when a step fails, and keeps what ran', async () => {
    const w = world();
    const fail = vi.fn(async (_s: ChainStep, _in: Output, i: number) => {
      if (i === 1) throw new Error('the disk is full');
      return { output: FOUND };
    });
    const run = new ChainRun(chainOf('threads about drift › export as Markdown'), { ...w.deps, exec: fail });
    await run.start();
    expect(run.state.phase).toBe('stopped');
    expect(run.state.stoppedBecause).toMatch(/Step 2.*the disk is full/);
    expect(run.state.states).toEqual(['done', 'stopped']);
  });
});
