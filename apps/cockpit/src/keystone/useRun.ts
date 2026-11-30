/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: commands and chains in the bar, as a hook
 *  Ref      |  K4a · items 2 to 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything the bar does with a request once it has
 *           |  read one: the preview row (what it will do, what
 *           |  decides it, what it asks, whether it has an Undo), the
 *           |  run, the Undo after it, friction by choice, and a chain
 *           |  of steps with its questions.
 *  How      |  A request that asks no more than the row already did
 *           |  (a second Enter for what takes something away) runs at
 *           |  once and raises an Undo notice where it has one. A
 *           |  request or a command you marked (hold, or type its
 *           |  name) and every chain go through ChainRun, which the
 *           |  RunView draws. The friction marks and the saved
 *           |  commands are read again before each step, so a change
 *           |  after the preview asks again.
 *  Note     |  `notify` carries the Undo: it always toasts, and lasts
 *           |  ten seconds.
 * ------------------------------------------------------------------
 */

import type { KeystoneFrictionMap } from '@nvx/contracts';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { api } from '../lib/api';
import type { SearchFilter } from '../lib/searchFilter';
import type { ThreadSummary } from '../lib/types';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useUi, worldPatch } from '../state/ui';
import { useTerminalUi } from '../terminal/store';
import { ChainRun, type ChainStep, type ChainVerb, parseChain } from './chain';
import { type ExecDeps, makeExec, type Named, runPlan } from './exec';
import type { GrammarCtx, PaneId, Plan } from './grammar';
import { match } from './match';
import type { PlanDeps } from './plan';
import { describeStep } from './steps';
import type { KItem } from './types';

export interface RunEnv {
  open: boolean;
  /** Close the bar. */
  close: () => void;
  navigate: PlanDeps['navigate'];
  /** Run a verb by id; false when there is none. */
  /** The command with this id (the verb list's own), to run. */
  verbById: (id: string) => { run: () => unknown } | undefined;
  /** Show a find's results in the bar. */
  find: PlanDeps['find'];
  threads: readonly ThreadSummary[];
  notebooks: readonly { id: string; title: string }[];
  thread: Named | null;
  friction: Readonly<KeystoneFrictionMap>;
  verbs: readonly (ChainVerb & { id: string })[];
}

const appearance = () => usePrefs.getState().prefs.appearance;

export const paneVisible = (pane: PaneId): boolean => {
  const ui = useUi.getState();
  if (pane === 'terminal') return useTerminalUi.getState().open;
  if (pane === 'sidebar') return ui.railOpen;
  if (pane === 'side-panel') return ui.drawerOpen;
  return ui.drawerOpen && ui.drawerTab === pane;
};

const inFilter = (t: ThreadSummary, f: SearchFilter): boolean =>
  (!f.notebook || t.notebookId === f.notebook) &&
  (!f.from || t.updatedAt.slice(0, 10) >= f.from) &&
  (!f.to || t.updatedAt.slice(0, 10) <= f.to);

/** The threads a find step matches: Core's message search and thread titles, narrowed by the filter. */
export async function findThreads(
  q: { query: string; filter: SearchFilter },
  threads: readonly ThreadSummary[],
): Promise<Named[]> {
  const out = new Map<string, Named>();
  const query = q.query.trim();
  if (query.length >= 2) {
    const qs = new URLSearchParams({ q: query, limit: '30' });
    for (const k of ['notebook', 'from', 'to'] as const) if (q.filter[k]) qs.set(k, q.filter[k] as string);
    const r = await api
      .get<{ items: { thread_id: string; title: string }[] }>(`/threads/search?${qs}`)
      .catch(() => ({ items: [] }));
    for (const h of r.items) out.set(h.thread_id, { id: h.thread_id, title: h.title });
    for (const t of threads)
      if (inFilter(t, q.filter) && match(query, { title: t.title }).score >= 0.6)
        out.set(t.id, { id: t.id, title: t.title });
  } else for (const t of threads) if (inFilter(t, q.filter)) out.set(t.id, { id: t.id, title: t.title });
  return [...out.values()].slice(0, 50);
}

export function useRun(env: RunEnv) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const chainRun = useRef<ChainRun | null>(null);
  const live = useRef(env);
  live.current = env;

  const execDeps = useCallback(
    (): ExecDeps => ({
      plan: {
        navigate: live.current.navigate,
        command: (id) => {
          // A command by id from a request: the verb list's own function, run now.
          const v = live.current.verbById(id);
          if (v) void v.run();
          return !!v;
        },
        setWorld: (w) =>
          usePrefs
            .getState()
            .set(
              'appearance',
              worldPatch(w === 'day' ? 'light' : w === 'night' ? 'dark' : 'system', appearance().schedule),
              { via: 'palette' },
            ),
        find: live.current.find,
      },
      findThreads: (q) => findThreads(q, live.current.threads),
      runVerb: async (id) => {
        const v = live.current.verbById(id);
        if (v) await v.run();
        return !!v;
      },
      exportThreads: async (ids) => (await import('../shell/BulkBar')).exportMany(ids),
      thread: live.current.thread,
      world: () => structuredClone(appearance()),
      restoreWorld: (was) => usePrefs.getState().set('appearance', was as never, { via: 'palette' }),
      paneVisible,
    }),
    [],
  );

  const savedOf = useCallback((s: ChainStep): string | undefined => {
    if (s.kind !== 'verb') return undefined;
    return live.current.verbs.find((v) => v.id === s.id)?.meta;
  }, []);

  const grammar = useMemo(
    (): GrammarCtx & { verbs: readonly ChainVerb[] } => ({
      notebooks: env.notebooks,
      threads: env.threads,
      thread: env.thread,
      verbs: env.verbs,
    }),
    [env.notebooks, env.threads, env.thread, env.verbs],
  );

  /** Run these steps through the chain machine, and draw it. */
  const startChain = useCallback(
    (steps: ChainStep[]) => {
      let finished = false;
      const run: ChainRun = new ChainRun(steps, {
        friction: () => live.current.friction,
        saved: savedOf,
        exec: makeExec(execDeps(), steps.length - 1),
        onChange: () => {
          bump();
          // One command that had to ask is over once it has run: close the bar the way every other command does, and
          // keep its Undo as a notice. A chain stays open, with what ran and its own Undo.
          if (finished || steps.length !== 1 || run.state.phase !== 'done') return;
          finished = true;
          live.current.close();
          if (run.canUndo)
            notify({
              level: 'success',
              title: run.state.views[0]?.words ?? '',
              body: 'Done.',
              undo: () => run.undo(),
              ttlMs: 10_000,
            });
        },
      });
      chainRun.current = run;
      bump();
      void run.start();
    },
    [execDeps, savedOf],
  );

  // The marks and the saved commands may change while a chain waits at a question: look at the step again.
  const savedKey = env.verbs.map((v) => v.meta ?? '').join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the marks and the saved text are the triggers
  useEffect(() => {
    chainRun.current?.refresh();
  }, [env.friction, savedKey]);
  // The bar closing ends what was waiting.
  useEffect(() => {
    if (!env.open) {
      chainRun.current?.halt('You closed it.');
      chainRun.current = null;
      bump();
    }
  }, [env.open]);

  const cancel = useCallback(() => {
    chainRun.current?.halt('You stopped it.');
    chainRun.current = null;
    bump();
  }, []);

  /** A request's own row: its words, and what Enter does. */
  const planItem = (p: Plan, key: string): KItem => {
    const step: ChainStep = { kind: 'plan', text: p.preview, plan: p };
    const view = describeStep(step, 0, { friction: env.friction });
    const asksMore = view.asks === 'hold' || view.asks === 'type';
    const searches = p.steps.some((s) => s.do === 'search');
    return {
      key,
      section: 'answer',
      title: p.preview,
      icon: p.destructive ? 'trash' : searches ? 'search' : 'command',
      fixed: true,
      meta: [`Decided by ${view.rungWords}`, undoWords(view.undo)].filter(Boolean).join('. '),
      ...(p.destructive && !asksMore ? { destructive: true } : {}),
      ...(p.steps.length ? {} : { disabled: p.note ?? 'Nothing to do' }),
      ...(searches || asksMore ? { stays: true } : {}),
      run: () => {
        if (asksMore) return startChain([step]);
        try {
          const r = runPlan(p, execDeps());
          if (r.undo)
            notify({ level: 'success', title: p.preview, body: 'Done.', undo: r.undo, ttlMs: 10_000 });
        } catch {
          notify({ level: 'warn', title: 'That cannot be done here', body: p.preview });
        }
      },
    };
  };

  /** The chain the typed text is, or null. */
  const chainOf = (query: string) => parseChain(query, grammar);

  /** The row for a chain: what it will do, step by step, and Enter to start it. */
  const chainItem = (query: string): KItem | null => {
    const parsed = chainOf(query);
    if (!parsed) return null;
    const steps = parsed.steps;
    const views = steps.map((s, i) => describeStep(s, i, { friction: env.friction, saved: savedOf(s) }));
    const title = parsed.problem
      ? `Step ${parsed.problem.step}: ${parsed.problem.words}`
      : `${steps.length} steps: ${views.map((v) => v.words).join(', then ')}`;
    return {
      key: 'chain preview',
      section: 'answer',
      title,
      icon: 'sequence',
      fixed: true,
      stays: true,
      ...(parsed.problem ? { disabled: 'Fix that step to run the chain' } : {}),
      run: () => startChain(steps),
    };
  };

  /** Each step of the chain typed, with what decides it, for the preview under its row. */
  const chainSteps = (query: string) => {
    const parsed = chainOf(query);
    return (
      parsed?.steps.map((s, i) => describeStep(s, i, { friction: env.friction, saved: savedOf(s) })) ?? []
    );
  };

  /** A command row you marked asks first: true when it took the choice (the bar stays open). */
  const guardVerb = (id: string, label: string): boolean => {
    if (!env.friction[id]) return false;
    startChain([{ kind: 'verb', text: label, id, label }]);
    return true;
  };

  const current = chainRun.current;
  return {
    run: current,
    active: current !== null,
    /** What the view's heading says: the one command, or how many steps. */
    title: !current
      ? ''
      : current.steps.length > 1
        ? `${current.steps.length} steps`
        : (current.state.views[0]?.words ?? ''),
    planItem,
    chainItem,
    chainSteps,
    guardVerb,
    cancel,
    /** Say what the screen has drawn: the newest question may now be answered. */
    seen: (id: number) => chainRun.current?.seen(id),
  };
}

export const undoWords = (u: 'none' | 'toggle' | 'toast'): string =>
  u === 'toggle' ? 'You can undo it' : u === 'toast' ? 'An Undo notice follows' : '';

export type Run = ReturnType<typeof useRun>;
