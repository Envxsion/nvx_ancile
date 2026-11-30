/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: chains
 *  Ref      |  K4a · item 2 · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "threads about drift › export as Markdown": read a
 *           |  line of steps, show every step with the rung that
 *           |  decides it, then run them one at a time, each result
 *           |  feeding the next.
 *  How      |  parseChain splits on › (or a spaced >), and reads each
 *           |  part as a request (the grammar), an export of what the
 *           |  step before found, or a command by its name (the
 *           |  palette's verbs, which include your saved commands).
 *           |  ChainRun is the machine: before each step it looks at
 *           |  the step again.
 *           |    - If it is not what the preview showed (a mark of
 *           |      friction was added, a saved command was edited), it
 *           |      asks again, in words, with what it now asks of you.
 *           |    - If it asks (a second Enter, a hold, a typed name),
 *           |      the chain stops at that step and runs nothing after
 *           |      it until the question is answered.
 *           |  A question counts as seen only once the screen has
 *           |  drawn it; a yes answers the newest question that was
 *           |  seen, never a newer one that has not yet been drawn.
 *  Note     |  Nothing here runs a step: `exec` does, with the same
 *           |  functions the rest of the bar uses (run.ts). The hold
 *           |  and the typed name are checked here, not in the screen.
 * ------------------------------------------------------------------
 */

import type { KeystoneFrictionMap } from '@nvx/contracts';
import { heldLongEnough, typedName } from './friction';
import { type GrammarCtx, parse as parsePlan, tidy } from './grammar';
import { match } from './match';
import { type Asks, type ChainStep, describeStep, type StepView } from './steps';

export type { ChainStep } from './steps';

/* ---- reading a chain ------------------------------------------------------------- */

export interface ChainVerb {
  id: string;
  label: string;
  words?: string | undefined;
  meta?: string | undefined;
}

export interface ChainCtx extends GrammarCtx {
  /** The commands there are, by name (the palette's verbs, and your saved commands among them). */
  verbs: readonly ChainVerb[];
}

export interface Parsed {
  steps: ChainStep[];
  /** A part that could not be read, so the chain cannot run. */
  problem?: { step: number; words: string };
}

const ARROW = /\s*›\s*|\s+>\s+/;
const EXPORT = /^export( them| these| those| it| all| the results)?( as| to| in)?( markdown| md)?( file)?$/;

function readPart(text: string, ctx: ChainCtx): ChainStep | { problem: string } | null {
  const t = tidy(text);
  if (!t) return null;
  if (EXPORT.test(t) && /\bmarkdown\b|\bmd\b/.test(t)) return { kind: 'export', text };
  const plan = parsePlan(text, ctx);
  if (plan?.question)
    return { problem: `“${text.trim()}” could mean more than one thing. Name it more exactly` };
  if (plan?.steps.length) return { kind: 'plan', text, plan };
  // A command by its name needs a name to go on: "5" is not "Open pinned item 5".
  if (t.length < 5) return null;
  let best: { v: ChainVerb; score: number } | undefined;
  for (const v of ctx.verbs) {
    const score = match(text, { title: v.label, words: v.words }).score;
    if (score >= 0.8 && (!best || score > best.score)) best = { v, score };
  }
  if (best) return { kind: 'verb', text, id: best.v.id, label: best.v.label };
  return null;
}

/** A chain, or null when the text is not one (one part; or a plain > that does not follow a request). */
export function parseChain(input: string, ctx: ChainCtx): Parsed | null {
  const parts = input.split(ARROW).map((p) => p.trim());
  if (parts.length < 2) return null;
  const explicit = input.includes('›');
  const steps: ChainStep[] = [];
  let problem: Parsed['problem'];
  for (const [i, part] of parts.entries()) {
    const read = part ? readPart(part, ctx) : null;
    // A spaced > may be a comparison ("5 > 3"): unless the first part is a request, it is not a chain.
    if (i === 0 && !read && !explicit) return null;
    if (read && 'problem' in read) {
      problem ??= { step: i + 1, words: read.problem };
    } else if (read) steps.push(read);
    else problem ??= { step: i + 1, words: `Keystone did not understand “${part}”` };
  }
  return problem ? { steps, problem } : { steps };
}

/* ---- running a chain ------------------------------------------------------------- */

/** What one step hands the next. */
export interface Output {
  threads?: { id: string; title: string }[];
  done?: true;
}

export interface ExecResult {
  output: Output;
  /** Take it back, where the step has an Undo of its own. */
  undo?: () => void;
  /** What it did, in words. */
  said?: string;
}

export interface ChainDeps {
  /** The friction marks as they are now (read again before every step). */
  friction: () => Readonly<KeystoneFrictionMap>;
  /** What a saved command is now, in words (read again before every step). */
  saved?: (step: ChainStep) => string | undefined;
  /** Run one step with what the step before found. */
  exec: (step: ChainStep, input: Output, index: number) => Promise<ExecResult>;
  /** The state changed: draw it again. */
  onChange?: () => void;
}

export interface Question {
  id: number;
  step: number;
  /** `changed`: the step is not what the preview showed; `needs` is what it now asks. */
  kind: 'changed' | 'enter' | 'hold' | 'type';
  /** What it asks of the person before it runs. */
  needs: Asks;
  words: string;
  /** For a typed name: the name. */
  word: string;
  fingerprint: string;
  /** The screen has drawn it. */
  seen: boolean;
}

export type StepState = 'waiting' | 'running' | 'done' | 'stopped';

export interface ChainState {
  phase: 'preview' | 'running' | 'asking' | 'done' | 'stopped';
  /** Every step as the person last saw it: first the preview, then any step that changed. */
  views: StepView[];
  states: StepState[];
  /** The step the chain is at. */
  at: number;
  /** Questions not yet answered, oldest first. */
  pending: Question[];
  said: (string | undefined)[];
  stoppedBecause?: string;
  undone: boolean;
}

export type Answer = { ok: true } | { ok: false; why: string };

export class ChainRun {
  readonly state: ChainState;
  private seq = 0;
  private readonly outputs: Output[] = [];
  private readonly undos: (() => void)[] = [];
  /** `${step}|${fingerprint}` the person has said yes to, with whatever it asked. */
  private readonly confirmed = new Set<string>();
  private halted = false;

  constructor(
    readonly steps: readonly ChainStep[],
    private readonly deps: ChainDeps,
  ) {
    const views = steps.map((s, i) => this.view(s, i));
    this.state = {
      phase: 'preview',
      views,
      states: steps.map(() => 'waiting'),
      at: 0,
      pending: [],
      said: [],
      undone: false,
    };
  }

  private view(step: ChainStep, i: number): StepView {
    return describeStep(step, i, { friction: this.deps.friction(), saved: this.deps.saved?.(step) });
  }

  private changed(): void {
    this.deps.onChange?.();
  }

  /** Run until a question or the end. */
  async start(): Promise<void> {
    this.state.phase = 'running';
    this.changed();
    await this.proceed();
  }

  /** The screen has drawn this question: a yes may now answer it. */
  seen(id: number): void {
    const q = this.state.pending.find((p) => p.id === id);
    if (q && !q.seen) {
      q.seen = true;
      this.changed();
    }
  }

  /** Something the chain depends on may have changed while it waits: look at the step again. */
  refresh(): void {
    if (this.state.phase !== 'asking') return;
    const i = this.state.at;
    const now = this.view(this.steps[i] as ChainStep, i);
    if (now.fingerprint === (this.state.views[i] as StepView).fingerprint) return;
    this.state.views[i] = now;
    this.raise(i, now, 'changed');
    this.changed();
  }

  private raise(step: number, view: StepView, kind: Question['kind']): void {
    // An older question the screen never drew is for a step that is no longer that step.
    this.state.pending = this.state.pending.filter((q) => q.seen || q.step !== step);
    const asked =
      view.asks === 'type'
        ? ` Type “${view.typeWord}” to run it.`
        : view.asks === 'hold'
          ? ' Hold Enter to run it.'
          : view.asks === 'enter'
            ? ' Press Enter again to run it.'
            : '';
    const words =
      kind === 'changed'
        ? `Step ${step + 1} changed since you saw it. Now: ${view.words}.${asked || ' Run it?'}`
        : view.asks === 'type'
          ? `Type “${view.typeWord}” to run step ${step + 1}: ${view.words}.`
          : view.asks === 'hold'
            ? `Hold Enter to run step ${step + 1}: ${view.words}.`
            : `Press Enter again to run step ${step + 1}: ${view.words}.`;
    this.seq += 1;
    this.state.pending.push({
      id: this.seq,
      step,
      kind,
      needs: view.asks,
      words,
      word: view.typeWord,
      fingerprint: view.fingerprint,
      seen: false,
    });
    this.state.phase = 'asking';
    this.state.at = step;
  }

  /** Stop where it is: a step already running finishes, and nothing after it starts. */
  halt(why: string): void {
    if (this.state.phase === 'done' || this.state.phase === 'stopped') return;
    this.halted = true;
    this.stop(why);
  }

  private stop(why: string): void {
    const i = this.state.at;
    if (this.state.states[i] !== 'done') this.state.states[i] = 'stopped';
    this.state.phase = 'stopped';
    this.state.stoppedBecause = why;
    this.state.pending = [];
    this.changed();
  }

  private async proceed(): Promise<void> {
    const { state } = this;
    while (state.at < this.steps.length) {
      if (this.halted) return;
      const i = state.at;
      const step = this.steps[i] as ChainStep;
      const now = this.view(step, i);
      const shown = state.views[i] as StepView;
      // Not what the person saw: say so before anything else, and say what it now asks.
      if (now.fingerprint !== shown.fingerprint) {
        state.views[i] = now;
        this.raise(i, now, 'changed');
        this.changed();
        return;
      }
      if (now.blocked) return this.stop(`Step ${i + 1} cannot run: ${now.blocked}`);
      if (now.asks !== 'none' && !this.confirmed.has(`${i}|${now.fingerprint}`)) {
        this.raise(i, now, now.asks);
        this.changed();
        return;
      }
      state.phase = 'running';
      state.states[i] = 'running';
      this.changed();
      try {
        const r = await this.deps.exec(step, this.outputs[i - 1] ?? {}, i);
        this.outputs[i] = r.output;
        if (r.undo) this.undos.push(r.undo);
        state.said[i] = r.said;
        state.states[i] = 'done';
        state.at = i + 1;
      } catch (err) {
        const reason = err instanceof Error && err.message ? err.message : 'it did not finish';
        return this.stop(`Step ${i + 1} stopped: ${reason}`);
      }
    }
    state.phase = 'done';
    this.changed();
  }

  /**
   * Answer the newest question the screen has drawn. A hold or a typed name is checked here. A question that
   * has been raised but not drawn is left for the next answer.
   */
  async answer(yes: boolean, proof: { heldMs?: number; typed?: string } = {}): Promise<Answer> {
    const { state } = this;
    if (state.phase !== 'asking') return { ok: false, why: 'There is nothing to answer now.' };
    const q = [...state.pending].reverse().find((p) => p.seen);
    if (!q) return { ok: false, why: 'There is nothing on screen to answer yet.' };
    if (!yes) {
      this.stop(`You stopped it before step ${q.step + 1}.`);
      return { ok: true };
    }
    if (q.needs === 'hold' && !heldLongEnough(proof.heldMs ?? 0))
      return { ok: false, why: 'Keep holding Enter a little longer.' };
    if (q.needs === 'type' && !typedName(proof.typed ?? '', q.word))
      return { ok: false, why: `Type “${q.word}” exactly to run it.` };
    this.confirmed.add(`${q.step}|${q.fingerprint}`);
    state.pending = state.pending.filter((p) => p.id !== q.id);
    this.changed();
    // A newer question is still waiting: it has to be shown, and answered, before the step runs.
    if (state.pending.length > 0) return { ok: true };
    await this.proceed();
    return { ok: true };
  }

  /** Take back what ran, newest first, where a step has an Undo. */
  undo(): number {
    const todo = [...this.undos].reverse();
    this.undos.length = 0;
    for (const u of todo) u();
    this.state.undone = todo.length > 0;
    this.changed();
    return todo.length;
  }

  get canUndo(): boolean {
    return this.undos.length > 0;
  }
}
