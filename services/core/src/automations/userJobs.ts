/**
 * ------------------------------------------------------------------
 *  Title    |  Your own automations
 *  Ref      |  docs/configuration.md#automations · ROADMAP Phase 5 · AU1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the automations you make in Admin do: ask a model,
 *           |  run a flow, re-check a notebook's web sources, remind
 *           |  you. Each is built on something Core already does.
 *  How      |  Ask and flow start a turn through startTurn(), exactly as
 *           |  sending a message does, marked `automation`: every tool
 *           |  call it makes still goes through permissions/decide, and
 *           |  base.cedar raises anything with side effects to critical,
 *           |  so it waits for you. Where the answer goes is the Output
 *           |  setting: a new thread each time, one thread every run adds
 *           |  to, or a note in a notebook. "Only tell me if it changed"
 *           |  waits for the answer and compares it with the last run's
 *           |  (a fingerprint kept in the automation's state): the same
 *           |  answer leaves nothing behind. Without that setting the run
 *           |  is not awaited: its record says it started and links the
 *           |  thread. A run that is still waiting for an approval makes
 *           |  the next run wait, and say so, rather than stack. Re-check
 *           |  calls Knowledge's stale check on the notebook's links;
 *           |  remind publishes a notification.
 *  Note     |  A shared thread that outgrows its context compacts as any
 *           |  thread does (the turn builds its context the usual way).
 *           |  A note's notebook decides what the run may use: the turn
 *           |  runs inside it, so a private notebook keeps its limits.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import type {
  AskModelConfig,
  AutomationOutput,
  NotifyConfig,
  RecheckSourcesConfig,
  RunFlowConfig,
  RunStatus,
  UserAutomationKind,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import type { EventBus } from '../events/bus';
import type { KnowledgeClient } from '../knowledge/client';
import { type StartedTurn, startTurn, type TurnDeps } from '../threads/service';
import { type ActionDeps, actionJobs } from './actionJobs';
import { type JobContext, type JobHandler, type JobResult, TargetGone } from './runner';

export interface UserJobDeps {
  /** A3: the webhook, append-note and export actions (actionJobs.ts). */
  actions?: ActionDeps;
  turn: TurnDeps;
  workspaceId: string;
  kn?: Pick<KnowledgeClient, 'get' | 'post'>;
  bus?: Pick<EventBus, 'publish'>;
  /** The flow still exists (a deleted flow fails the run with a reason). */
  flowExists?: (id: string) => Promise<boolean>;
  /** A notebook's title, or null when it is gone. */
  notebookTitle?: (id: string) => Promise<string | null>;
  /** AU1: wait for a started answer to finish (or to stop at an approval) and read it. */
  finish?: (started: StartedTurn, signal: AbortSignal) => Promise<{ status: RunStatus; text: string }>;
  /** AU1: put an answer in a notebook as a note. */
  addNote?: (n: { notebook_id: string; title: string; content_md: string }) => Promise<{ id: string }>;
  now?: () => Date;
  /**
   * PV2a: the sentence for a model on a plan whose terms allow only interactive use (fabric/plan-gate.ts), or
   * null. The run does not start, and the automation's card shows the sentence.
   */
  interactiveOnly?: (modelId: string) => string | null;
}

const enc = encodeURIComponent;

/** What it works on is gone: the runner pauses the automation with this reason rather than failing every run. */
function gone(what: string, fix: string, target: string | null = null): Error {
  return new TargetGone(
    `${what} no longer exists. Paused until you ${fix.charAt(0).toLowerCase()}${fix.slice(1)}`,
    target,
  );
}

/** What an ask or flow automation remembers between runs (AutomationRunner keeps it as `state`). */
export type AskState = {
  /** The thread "add to one thread" keeps adding to. */
  thread_id?: string;
  /** The last started run, until it is seen to finish. */
  pending?: { run_id: string; thread_id: string } | null;
  /** A fingerprint of the last answer, for "only tell me if it changed". */
  last_hash?: string;
};

/** Runs still going or waiting for a person: the next run does not start beside them. */
const BUSY: ReadonlySet<RunStatus> = new Set([
  'queued',
  'running',
  'waiting_approval',
  'waiting_compute',
  'interrupted',
]);

/** The same answer with different spacing or capitals is the same answer. */
export function fingerprint(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\s+/g, ' ').trim().toLowerCase())
    .digest('hex')
    .slice(0, 24);
}

export function userJobs(deps: UserJobDeps): Record<UserAutomationKind, JobHandler> {
  const now = deps.now ?? (() => new Date());
  const day = () => now().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const { repo } = deps.turn;

  const checkNotebook = async (id: string | null) => {
    if (!id || !deps.notebookTitle) return;
    if ((await deps.notebookTitle(id)) === null)
      throw gone('The notebook it uses', 'Edit the automation and pick another notebook.', `notebook:${id}`);
  };

  /** A thread with nothing in it yet. */
  const makeThread = (title: string, notebookId: string | null) =>
    repo.createThread({
      id: `thr_${ulid()}`,
      workspace_id: deps.workspaceId,
      title,
      notebook_id: notebookId,
      settings: { model: null },
    });

  /** Take back what an unchanged run wrote, so it leaves no trace. */
  const takeBack = async (
    kind: 'thread' | 'messages',
    thread: { id: string; active_head_id?: string | null },
    started: StartedTurn,
    headBefore: string | null,
  ) => {
    if (kind === 'thread') {
      await repo.deleteThread(thread.id);
      await repo.purge([thread.id]);
      return;
    }
    await repo.discardMessages([started.user_message_id, started.assistant_message_id]);
    await repo.patchThread(thread.id, headBefore ? { active_head_id: headBefore } : {});
  };

  /** Send the prompt and put the answer where the Output setting says. */
  const ask = async (
    ctx: JobContext,
    signal: AbortSignal,
    c: {
      prompt: string;
      notebook_id: string | null;
      model?: string | null;
      flow_id?: string;
      output?: AutomationOutput;
      only_if_changed?: boolean;
    },
  ): Promise<JobResult> => {
    const output: AutomationOutput = c.output ?? { kind: 'new_thread' };
    const onlyIfChanged = c.only_if_changed === true;
    const state = (ctx.state ?? {}) as AskState;

    // 0. PV2a: an automation is work nobody watches. A plan whose terms allow only interactive use is never
    // used for it: nothing starts, and the card says why in the maker's terms.
    const refusal = c.model ? (deps.interactiveOnly?.(c.model) ?? null) : null;
    if (refusal) return { status: 'skipped', outcome: 'skipped', detail: refusal, state };
    const notes: string[] = [];

    // 1. The last run is still going, or waiting for you: wait too, and say so. Never stack.
    if (state.pending) {
      const last = await deps.turn.runs.get(state.pending.run_id).catch(() => undefined);
      if (last && BUSY.has(last.status)) {
        const t = await repo.getThread(state.pending.thread_id).catch(() => undefined);
        const where = t ? ` in "${t.title}"` : '';
        const waiting = last.status === 'waiting_approval' || last.status === 'interrupted';
        return {
          status: 'skipped',
          outcome: 'busy',
          detail: waiting
            ? `The last run is still waiting for your approval${where}. This run did not start; answer that one first.`
            : `The last run is still going${where}. This run did not start.`,
          ...(t && { href: `/t/${t.id}` }),
          state,
        };
      }
    }

    // 2. Where it goes. A target that is gone is said so, and the run falls back to a new thread.
    let notebookId = c.notebook_id;
    let target: 'new' | 'shared' | 'note' = 'new';
    if (output.kind === 'one_thread') target = 'shared';
    if (output.kind === 'notebook_note') {
      const nbTitle = deps.notebookTitle ? await deps.notebookTitle(output.notebook_id) : output.notebook_id;
      if (nbTitle === null)
        notes.push('The notebook it writes to is gone, so the answer is in a new thread.');
      else {
        target = 'note';
        // The note's notebook decides what the run may use: the turn runs inside it (a private one keeps its limits).
        notebookId = output.notebook_id;
      }
    }
    await checkNotebook(notebookId);

    let thread: Awaited<ReturnType<typeof makeThread>> | undefined;
    let continuing = false;
    if (target === 'shared') {
      const id = state.thread_id ?? (output.kind === 'one_thread' ? output.thread_id : null);
      const existing = id ? await repo.getThread(id) : undefined;
      if (existing) {
        thread = existing;
        continuing = true;
      } else if (id) notes.push('The thread it adds to is gone, so this run started a new one.');
    }
    if (!thread) {
      const title = target === 'shared' ? ctx.title : `${ctx.title}, ${day()}`;
      thread = await makeThread(title, notebookId);
      // A note's working thread is not something to browse: it is kept, out of the way.
      if (target === 'note') await repo.patchThread(thread.id, { archived: true });
    }

    // Somebody is writing in the shared thread right now: this run waits for the next time.
    if (continuing && (await deps.turn.runs.activeForThread(thread.id)).length > 0)
      return {
        status: 'skipped',
        outcome: 'busy',
        detail: `A reply is in progress in "${thread.title}", so this run waited. It tries again next time.`,
        href: `/t/${thread.id}`,
        state,
      };

    // 3. Send it. A shared thread continues from where it stopped; the turn compacts its context as any does.
    const headBefore = continuing ? (thread.active_head_id ?? null) : null;
    const started = await startTurn(deps.turn, {
      thread,
      user: { parentId: headBefore, parts: [{ type: 'text', text: c.prompt }] },
      ...(c.model && { model: c.model }),
      ...(c.flow_id && { flowId: c.flow_id }),
      taskClass: 'chat.default',
      automation: true,
      provenanceExtra: { automation_id: ctx.id },
    });
    // RL1c: the answer is a child of this firing's parent run.
    await ctx.link?.(started.run_id);
    const keep: AskState = {
      ...(target === 'shared' && { thread_id: thread.id }),
      ...(state.last_hash && { last_hash: state.last_hash }),
    };
    const href = `/t/${thread.id}`;
    const said = (s: string) => [...notes, s].join(' ');

    // Not awaited (today's way): the card says it started; the thread shows how it went.
    const needsAnswer = onlyIfChanged || target === 'note';
    if (!needsAnswer || !deps.finish) {
      return {
        status: 'succeeded',
        detail: said(
          target === 'shared' ? `Added to "${thread.title}".` : `Started an answer in "${thread.title}".`,
        ),
        href,
        state: { ...keep, pending: { run_id: started.run_id, thread_id: thread.id } },
        ...(target === 'shared' &&
          !outputHasThread(output, thread.id) && {
            config: { output: { kind: 'one_thread', thread_id: thread.id } },
          }),
      };
    }

    // 4. Wait for the answer, to compare it or to file it.
    const done = await deps.finish(started, signal);
    if (BUSY.has(done.status)) {
      return {
        status: 'succeeded',
        detail: said(
          done.status === 'waiting_approval' || done.status === 'interrupted'
            ? `Waiting for your approval in "${thread.title}". The next run waits for it.`
            : `Still answering in "${thread.title}". The next run waits for it.`,
        ),
        href,
        state: { ...keep, pending: { run_id: started.run_id, thread_id: thread.id } },
      };
    }
    if (done.status === 'failed') throw new Error(`The answer failed. Open "${thread.title}" to see why.`);
    if (done.status === 'cancelled')
      return {
        status: 'skipped',
        detail: said(`The answer was stopped in "${thread.title}".`),
        href,
        state: keep,
      };

    const hash = fingerprint(done.text);
    if (onlyIfChanged && state.last_hash === hash) {
      // The same as last time: nothing to tell you. What this run wrote is taken back.
      if (target === 'shared') await takeBack('messages', thread, started, headBefore);
      else await takeBack('thread', thread, started, null);
      return {
        status: 'succeeded',
        outcome: 'unchanged',
        detail: said('Nothing changed since the last run, so nothing was added.'),
        state: { ...keep, last_hash: hash },
        ...(target === 'shared' && { href }),
      };
    }

    if (target === 'note') {
      const noteTitle = `${ctx.title}, ${day()}`;
      const nb = await deps.notebookTitle?.(notebookId ?? '');
      if (!deps.addNote) throw new Error('Notes are not available here.');
      await deps.addNote({ notebook_id: notebookId ?? '', title: noteTitle, content_md: done.text });
      return {
        status: 'succeeded',
        detail: said(`Added the note "${noteTitle}"${nb ? ` to ${nb}` : ''}.`),
        href: `/n/${notebookId}`,
        state: { ...keep, last_hash: hash },
      };
    }
    return {
      status: 'succeeded',
      detail: said(
        onlyIfChanged
          ? `It changed. ${target === 'shared' ? 'Added' : 'Answered'} in "${thread.title}".`
          : target === 'shared'
            ? `Added to "${thread.title}".`
            : `Answered in "${thread.title}".`,
      ),
      href,
      state: { ...keep, last_hash: hash },
      ...(target === 'shared' &&
        !outputHasThread(output, thread.id) && {
          config: { output: { kind: 'one_thread', thread_id: thread.id } },
        }),
    };
  };

  return {
    ...actionJobs({ notebookTitle: deps.notebookTitle, ...deps.actions }),
    ask_model: async (config, signal, ctx) => {
      const c = config as AskModelConfig;
      return ask(ctx, signal, {
        prompt: c.prompt,
        notebook_id: c.notebook_id ?? null,
        model: c.model ?? null,
        ...(c.output && { output: c.output }),
        only_if_changed: c.only_if_changed === true,
      });
    },

    run_flow: async (config, signal, ctx) => {
      const c = config as RunFlowConfig;
      if (deps.flowExists && !(await deps.flowExists(c.flow_id)))
        throw gone('The flow it runs', 'Edit the automation and pick another flow.');
      return ask(ctx, signal, {
        prompt: c.prompt,
        notebook_id: c.notebook_id ?? null,
        flow_id: c.flow_id,
        ...(c.output && { output: c.output }),
        only_if_changed: c.only_if_changed === true,
      });
    },

    recheck_sources: async (config) => {
      const c = config as RecheckSourcesConfig;
      if (!deps.kn) return { status: 'skipped', detail: 'The Knowledge service is not connected.' };
      await checkNotebook(c.notebook_id);
      const sources = await deps.kn.get<
        { id: string; kind: string }[] | { items: { id: string; kind: string }[] }
      >(`/notebooks/${enc(c.notebook_id)}/sources`);
      const list = Array.isArray(sources) ? sources : sources.items;
      const links = list.filter((s) => s.kind === 'url').map((s) => s.id);
      const href = `/n/${c.notebook_id}`;
      if (!links.length) return { status: 'skipped', detail: 'The notebook has no web sources.', href };
      // TODO(phase-5): IB1b: see automations/jobs.ts (a command to Knowledge by HTTP today).
      const r = await deps.kn.post<Record<string, unknown>>('/maintenance/stale-check', {
        source_ids: links,
        force: true,
      });
      const checked = typeof r.checked === 'number' ? r.checked : links.length;
      const stale = typeof r.stale === 'number' ? r.stale : 0;
      return {
        status: 'succeeded',
        detail: `Checked ${checked} ${checked === 1 ? 'link' : 'links'}; ${stale} changed.`,
        href,
      };
    },

    notify: async (config, _signal, ctx) => {
      const c = config as NotifyConfig;
      if (!deps.bus) return { status: 'skipped', detail: 'Notifications are not available here.' };
      await deps.bus.publish({
        type: 'notification',
        id: `ntf_${ctx.id}_${now().getTime()}`,
        level: 'info',
        title: c.title,
        ...(c.body && { body: c.body }),
        action: { label: 'Open automations', href: '/settings/extensions#automations' },
      });
      return { status: 'succeeded', detail: 'Sent the reminder.' };
    },
  };
}

/** Does the saved Output already name this thread? Then there is nothing new to remember in the config. */
function outputHasThread(output: AutomationOutput, threadId: string): boolean {
  return output.kind === 'one_thread' && output.thread_id === threadId;
}

/**
 * Wait for a started turn to finish, or to stop at an approval, and read its answer. Used by Core's
 * wiring (main.ts); tests pass their own `finish`. Looks at the run every `pollMs`.
 */
export function awaitAnswer(
  deps: Pick<TurnDeps, 'repo' | 'runs'>,
  opts: { pollMs?: number; maxWaitMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): NonNullable<UserJobDeps['finish']> {
  const pollMs = opts.pollMs ?? 1_500;
  // One job runs at a time, so a slow answer must not hold up the others for long: after this it is left to finish, and the next run waits for it.
  const maxWait = opts.maxWaitMs ?? 4 * 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (started, signal) => {
    let waited = 0;
    for (;;) {
      const run = await deps.runs.get(started.run_id);
      const status = run?.status ?? 'failed';
      if (
        !BUSY.has(status) ||
        status === 'waiting_approval' ||
        status === 'interrupted' ||
        signal.aborted ||
        waited >= maxWait
      ) {
        const m = await deps.repo.getMessage(started.assistant_message_id);
        const text = (m?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
        return {
          status: (signal.aborted || waited >= maxWait) && BUSY.has(status) ? 'running' : status,
          text,
        };
      }
      await sleep(pollMs);
      waited += pollMs;
    }
  };
}
