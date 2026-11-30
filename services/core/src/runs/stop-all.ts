/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything
 *  Ref      |  ROADMAP.md RL1 section 3.5 · DESIGN.md §11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One press stops all the work Ancile is doing for you:
 *           |  every run that has not ended (chat turns, agents, the lab,
 *           |  Claude Code, research, fact checks, flow tries, the turns
 *           |  your automations started), chat imports and a meaning-
 *           |  search re-embed. Your own automations are held until you
 *           |  press Resume. GPU nodes are listed and never stopped.
 *  How      |  Runs go through the same compare-and-set as a single
 *           |  Stop (RunWorker.cancel), all at once, and each is then
 *           |  read back: it counts as stopped only when its status is
 *           |  cancelled. A runner that has not answered inside the
 *           |  grace is reported with a reason and asked again twice
 *           |  more in the background. Each stopped run records
 *           |  `stopped_by: stop_all` in the ledger. Everything that
 *           |  can fail is caught: a fault in one runner never keeps the
 *           |  others from stopping.
 *  Note     |  Answers inside one second (GRACE_MS leaves room for the
 *           |  round trip). The result and the bus message carry counts
 *           |  and reasons only, never a title or a notebook.
 * ------------------------------------------------------------------
 */

import type {
  RunStatus,
  RunsStoppedAll,
  StopAllFailure,
  StopAllKind,
  StopAllNode,
  StopAllPreview,
  StopAllResult,
  StopCount,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { RunRecord } from './engine';

const log = logFor('stop-all');

/** How long a runner has to answer Stop before it is reported as not stopped. */
export const GRACE_MS = 700;
/** After the grace, the runs that did not answer are asked again this often, this many times. */
const RETRY_MS = 1000;
const RETRIES = 2;

const ENDED = new Set<RunStatus>(['succeeded', 'failed', 'cancelled', 'interrupted']);

export interface StopAllDeps {
  runs: {
    allActive(): Promise<RunRecord[]>;
    get(id: string): Promise<RunRecord | undefined>;
  };
  worker: { cancel(id: string): Promise<RunStatus | null> };
  ledger?: { markStopped(ids: readonly string[], by: 'stop_all'): Promise<void> };
  /** Claude Code turns that are mid-answer. Their runs are cancelled above; this asks the bridge to interrupt too. */
  claude?: { interruptAll(): Promise<number> };
  /** Engine turns over the Agent Client Protocol (EH1a): ask each open engine to stop, close any that does not. */
  engines?: { interruptAll(): Promise<number> };
  /** WS2: agent terminal tabs stop with the runs; Your shell is the person's own and is never stopped. */
  terminals?: { stopAgentTabs(): number; stopPreview(): { agentTabs: number; yourShellOpen: boolean } };
  /** Chat imports: how many are going, and stop them (they keep what came in; starting the file again carries on). */
  imports?: { active(): Promise<number>; stopAll(): Promise<number> };
  /** A meaning-search re-embed. */
  embedding?: { running(): Promise<boolean>; cancel(): Promise<unknown> };
  /** Your own automations. */
  automations?: {
    hold(on: boolean): Promise<void>;
    readonly heldByStop: boolean;
    readonly runningYours: number;
  };
  /** The nodes that are up. Listed, never stopped. Null means the Controller could not be asked. */
  nodes?: () => Promise<StopAllNode[] | null>;
  publish?: (m: RunsStoppedAll) => void | Promise<void>;
  now?: () => number;
  graceMs?: number;
  /** Tests turn the background retries off. */
  retryMs?: number;
}

/** Resolves to `fallback` if `p` has not settled in `ms`, and never rejects. */
async function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p.catch(() => fallback),
      new Promise<T>((r) => {
        timer = setTimeout(() => r(fallback), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function tally(kinds: readonly StopAllKind[]): StopCount[] {
  const m = new Map<StopAllKind, number>();
  for (const k of kinds) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].map(([kind, count]) => ({ kind, count }));
}

export class StopAll {
  constructor(private readonly deps: StopAllDeps) {}

  private get grace() {
    return this.deps.graceMs ?? GRACE_MS;
  }

  /** What a press would stop now. Counts only. */
  async preview(): Promise<StopAllPreview> {
    const { deps } = this;
    const runs = (await deps.runs.allActive().catch(() => [] as RunRecord[])).map(
      (r) => r.kind as StopAllKind,
    );
    const items = tally(runs);
    const imports = await deps.imports?.active().catch(() => 0);
    if (imports) items.push({ kind: 'import', count: imports });
    const tabs = deps.terminals?.stopPreview().agentTabs ?? 0;
    if (tabs) items.push({ kind: 'terminal', count: tabs });
    if (await deps.embedding?.running().catch(() => false)) items.push({ kind: 'embedding', count: 1 });
    const nodes = deps.nodes
      ? await within(
          deps.nodes().catch(() => null),
          this.grace,
          null,
        )
      : [];
    return {
      items,
      automations_running: deps.automations?.runningYours ?? 0,
      automations_held: deps.automations?.heldByStop ?? false,
      nodes: nodes ?? [],
      nodes_known: nodes !== null,
    };
  }

  /** Stop it all. Never throws. `by` is who pressed it, for the log. */
  async stopAll(by: { principal?: string; via: 'browser' | 'key' }): Promise<StopAllResult> {
    const { deps } = this;
    const now = deps.now ?? Date.now;
    const t0 = now();
    const stopped: StopAllKind[] = [];
    const failed: StopAllFailure[] = [];

    // Hold first, so an automation due this second does not start a run while the others are stopping.
    await within(deps.automations?.hold(true) ?? Promise.resolve(), this.grace, undefined);

    const runs = await within(deps.runs.allActive(), this.grace, [] as RunRecord[]);
    const cancelled: string[] = [];

    const stopRun = async (run: RunRecord) => {
      const kind = run.kind as StopAllKind;
      const until = now() + this.grace;
      const outcome = await within(this.cancelAndConfirm(run.id, until, now), this.grace, 'slow' as const);
      if (outcome === 'cancelled') {
        stopped.push(kind);
        cancelled.push(run.id);
      } else if (outcome === 'slow')
        failed.push({
          kind,
          id: run.id,
          reason: 'It has not answered Stop yet. Ancile asks it again for a few seconds.',
        });
      else if (outcome === 'gone')
        failed.push({ kind, id: run.id, reason: 'This run could not be found any more.' });
      // 'ended': it finished on its own a moment before; there was nothing to stop.
    };

    const other = async () => {
      const [claude, engineTurns, imports, embed] = await Promise.all([
        within(deps.claude?.interruptAll() ?? Promise.resolve(0), this.grace, -1),
        within(deps.engines?.interruptAll() ?? Promise.resolve(0), this.grace, -1),
        within(deps.imports?.stopAll() ?? Promise.resolve(0), this.grace, -1),
        within(this.stopEmbedding(), this.grace, 'error' as const),
      ]);
      if (claude < 0)
        failed.push({ kind: 'claude_code', id: null, reason: 'Claude Code did not answer Stop in time.' });
      if (engineTurns < 0)
        failed.push({ kind: 'engine', id: null, reason: 'An engine did not answer Stop in time.' });
      if (imports < 0)
        failed.push({ kind: 'import', id: null, reason: 'A chat import did not answer Stop in time.' });
      else for (let i = 0; i < imports; i++) stopped.push('import');
      if (embed === 'error')
        failed.push({
          kind: 'embedding',
          id: null,
          reason: 'The knowledge service did not answer. Check Settings, Knowledge and memory.',
        });
      else if (embed === 'stopped') stopped.push('embedding');
    };

    const nodesP = deps.nodes
      ? within(
          deps.nodes().catch(() => null),
          this.grace,
          null,
        )
      : Promise.resolve([]);
    const [, nodes] = await Promise.all([Promise.all([...runs.map(stopRun), other()]), nodesP]);

    await within(deps.ledger?.markStopped(cancelled, 'stop_all') ?? Promise.resolve(), this.grace, undefined);

    // WS2: agent terminal tabs stop. Your shell keeps running: it belongs to the person.
    const yourShellOpen = deps.terminals?.stopPreview().yourShellOpen ?? false;
    const tabsStopped = deps.terminals?.stopAgentTabs() ?? 0;
    for (let i = 0; i < tabsStopped; i++) stopped.push('terminal');

    const result: StopAllResult = {
      stopped: tally(stopped),
      failed,
      automations_held: deps.automations?.heldByStop ?? false,
      nodes: nodes ?? [],
      took_ms: Math.max(0, now() - t0),
      ...(yourShellOpen && { your_shell_kept_running: true }),
    };
    log.info(
      {
        principal: by.principal ?? null,
        via: by.via,
        stopped: result.stopped,
        not_stopped: failed.length,
        took_ms: result.took_ms,
      },
      by.via === 'key' ? 'stop everything, called by a script with the install key' : 'stop everything',
    );
    void Promise.resolve(
      deps.publish?.({
        stopped: result.stopped,
        failed: failed.map((f) => ({ kind: f.kind, reason: f.reason })),
      }),
    ).catch(() => undefined);
    this.askAgain(failed.filter((f) => f.id).map((f) => f.id as string));
    return result;
  }

  /** Resume: your automations run again. */
  async resume(): Promise<void> {
    await this.deps.automations?.hold(false);
  }

  /**
   * Cancel one run and read it back. 'cancelled' once the stored status says so (a run executing here
   * finalises a moment after its abort, so this waits for that, not for the abort alone). Gives up at `until`.
   */
  private async cancelAndConfirm(
    id: string,
    until: number,
    now: () => number,
  ): Promise<'cancelled' | 'ended' | 'gone' | 'slow'> {
    const { deps } = this;
    const first = await deps.worker.cancel(id);
    if (first === null) return 'gone';
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    while (now() < until) {
      const run = await deps.runs.get(id);
      if (!run) return 'gone';
      if (ENDED.has(run.status)) return run.status === 'cancelled' ? 'cancelled' : 'ended';
      await sleep(15);
    }
    return 'slow';
  }

  private async stopEmbedding(): Promise<'stopped' | 'idle' | 'error'> {
    const e = this.deps.embedding;
    if (!e) return 'idle';
    try {
      if (!(await e.running())) return 'idle';
      await e.cancel();
      return 'stopped';
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'the re-embed could not be stopped');
      return 'error';
    }
  }

  /** A runner that did not answer is asked again a couple of times; the popover already named it. */
  private askAgain(ids: string[]): void {
    if (!ids.length) return;
    const every = this.deps.retryMs ?? RETRY_MS;
    let left = RETRIES;
    const tick = () => {
      void (async () => {
        const open = [];
        for (const id of ids) {
          const run = await this.deps.runs.get(id).catch(() => undefined);
          if (run && !ENDED.has(run.status)) open.push(id);
        }
        for (const id of open) await this.deps.worker.cancel(id).catch(() => undefined);
        const done: string[] = [];
        for (const id of ids) {
          const run = await this.deps.runs.get(id).catch(() => undefined);
          if (run?.status === 'cancelled') done.push(id);
        }
        await this.deps.ledger?.markStopped(done, 'stop_all').catch(() => undefined);
        if (open.length && --left > 0) setTimeout(tick, every).unref?.();
      })();
    };
    setTimeout(tick, every).unref?.();
  }
}
