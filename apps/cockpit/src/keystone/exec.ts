/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: running a step
 *  Ref      |  K4a · items 2 and 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Do one step of a command or a chain with the functions
 *           |  the rest of the app uses, hand its result to the next
 *           |  step, and give back an Undo where the step has one.
 *  How      |  A request is run by `executePlan` (plan.ts), after
 *           |  noting what it will change so it can be put back: the
 *           |  theme the window was in, whether a pane was open. A
 *           |  command by name is the palette's own function (so its
 *           |  own Undo, checks and the Trash are the ones it always
 *           |  has). A find inside a chain is asked of Core and
 *           |  returns the threads it found; an export writes them as
 *           |  one Markdown file.
 *  Note     |  A find that feeds another step answers with threads
 *           |  only. TODO(phase-5): notes, sources and runs as chain
 *           |  results (K3's typed commands).
 * ------------------------------------------------------------------
 */

import type { SearchFilter } from '../lib/searchFilter';
import type { ChainDeps, ChainStep, ExecResult, Output } from './chain';
import type { PaneId, Plan } from './grammar';
import { executePlan, type PlanDeps, showPane } from './plan';
import { factsOf } from './steps';

export interface Named {
  id: string;
  title: string;
}

export interface ExecDeps {
  plan: PlanDeps;
  /** The threads a find step matches. */
  findThreads: (q: { query: string; filter: SearchFilter }) => Promise<Named[]>;
  /** Run a command by its id, once; true when it was there to run. */
  runVerb: (id: string) => boolean | Promise<boolean>;
  /** Write these threads as one Markdown file; says what it did through its own notice. */
  exportThreads: (ids: string[]) => Promise<void>;
  /** The thread on screen, for "export this one". */
  thread: Named | null;
  /** What the window's theme is now, so a step that changes it can be put back. */
  world: () => unknown;
  restoreWorld: (was: unknown) => void;
  paneVisible: (pane: PaneId) => boolean;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Undo for a request's steps that change the window and can be put back. */
function undoFor(plan: Plan, d: ExecDeps): (() => void) | undefined {
  const undos: (() => void)[] = [];
  for (const s of plan.steps) {
    if (s.do === 'world') {
      const was = d.world();
      undos.push(() => d.restoreWorld(was));
    } else if (s.do === 'pane') {
      const was = d.paneVisible(s.pane);
      if (was !== s.show) undos.push(() => showPane(s.pane, was));
    } else if (s.do === 'command' && factsOf(s.id).undo === 'toggle') {
      undos.push(() => void d.runVerb(s.id));
    }
  }
  return undos.length
    ? () => {
        for (const u of undos.reverse()) u();
      }
    : undefined;
}

/** Run a request once: what it says, and the Undo that puts the window back. */
export function runPlan(plan: Plan, d: ExecDeps): { undo?: (() => void) | undefined; stays: boolean } {
  const undo = undoFor(plan, d);
  const r = executePlan(plan, d.plan);
  if (r.missing.length) throw new Error('That cannot be done here');
  return { undo, stays: r.stays };
}

export function makeExec(d: ExecDeps, last: number): ChainDeps['exec'] {
  return async (step: ChainStep, input: Output, index: number): Promise<ExecResult> => {
    if (step.kind === 'export') {
      const threads = input.threads?.length ? input.threads : d.thread ? [d.thread] : [];
      if (!threads.length)
        throw new Error('there is nothing to export. Say which threads first, or open one');
      await d.exportThreads(threads.map((t) => t.id));
      return { output: { done: true }, said: `Exported ${plural(threads.length, 'thread')}` };
    }
    if (step.kind === 'verb') {
      if (!(await d.runVerb(step.id))) throw new Error(`“${step.label}” is not available here`);
      return { output: { done: true }, said: step.label };
    }
    const first = step.plan.steps[0];
    // A find: inside a chain it hands its threads on. Last in the chain, it shows its results in the bar.
    if (first?.do === 'search' && index < last) {
      if (first.what !== 'threads' && first.what !== 'everything')
        throw new Error('a find in the middle of a chain can only find threads for now');
      const threads = await d.findThreads({ query: first.query, filter: first.filter });
      return { output: { threads }, said: `Found ${plural(threads.length, 'thread')}` };
    }
    const r = runPlan(step.plan, d);
    return { output: { done: true }, said: step.plan.preview, ...(r.undo ? { undo: r.undo } : {}) };
  };
}
