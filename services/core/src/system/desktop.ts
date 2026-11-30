/**
 * ------------------------------------------------------------------
 *  Title    |  Desktop host
 *  Ref      |  ROADMAP rows DK1, NT1, UP1, DL1 · docs/desktop.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit has no native access. This is the one place
 *           |  the desktop shell and the Cockpit meet: what closing the
 *           |  window does, what is running and waiting (for the quit
 *           |  check), which events deserve a native notification, and
 *           |  the commands the Cockpit gives the shell (update
 *           |  actions, quit).
 *  How      |  The shell asks GET /internal/v1/desktop/poll?after=N
 *           |  with the service token and gets what is new since N:
 *           |  notifications and commands, plus the counts. It is a
 *           |  long poll (&epoch=E&wait=55): Core holds the question,
 *           |  up to 55 s, until something is queued, the close choice
 *           |  changes or a count moves (wake), and the shell asks
 *           |  again at once, so nothing polls at rest. The epoch is
 *           |  how a change between two questions is never waited out.
 *           |  Core listens to the event bus and queues a
 *           |  notification for an approval that waits, a run that took
 *           |  30 seconds or more, and a notice in a category the
 *           |  person set to "Desktop" (Settings → Notifications). A
 *           |  private notebook gives a title and no body, and a notice
 *           |  the bus stamped private says only "A private notebook
 *           |  needs you" (IB1 §7: the OS may mirror what it shows to
 *           |  another device). A notification is queued once per id.
 *           |  The shell shows it only while the window is not in front.
 *           |  Pro (feature `desktop`, asked at the moment of use): an
 *           |  ordinary approval carries Approve and Deny, and
 *           |  scheduled jobs keep going with the window hidden. A
 *           |  critical request never carries buttons.
 *  Note     |  Nothing here answers an approval by itself: a button
 *           |  press is a click on the notification, and goes through
 *           |  Pro and Core's own approval route.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  CloseBehaviour,
  DESKTOP_HOLD_MAX_S,
  DesktopApprovalAction,
  DesktopCloseReport,
  type DesktopCommand,
  type DesktopCommandKind,
  DesktopCommandRequest,
  type DesktopNotification,
  DesktopPatch,
  type DesktopPoll,
  type DesktopState,
  type DesktopTray,
  DesktopUpdatedReport,
  DesktopWindowReport,
  dndActive,
  type GlobalEvent,
  type LastUpdate,
  NotificationPrefs,
  PRIVATE_THREAD_TITLE,
  toFlat,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import type { Listener, MessageBus } from '../events/bus';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import { logFor } from '../obs/logger';
import type { ProDesktop } from '../pro/types';
import type { ScopeResolver } from '../scopes';
import type { SettingsStore } from '../settings';
import { followRoutes } from './follow';

const log = logFor('desktop');

/** A run shorter than this is not worth a notification: you were watching it. */
export const LONG_RUN_MS = 30_000;
const KEEP = 100;
const TRAY_THREADS = 5;
/** What the OS is told in place of a private scope's notice (IB1 §7). */
export const PRIVATE_NOTICE = 'A private notebook needs you';
const CLOSE = 'desktop.close';
const LAST_UPDATE = 'desktop.last_update';

type Category = 'approvals' | 'runs' | 'sources' | 'health' | 'memory';
type Where = 'desktop' | 'toast' | 'centre' | 'off';

interface Approval {
  id: string;
  status: string;
  tier: 'gated' | 'critical';
  tool: string;
  resource: string;
  thread_id: string | null;
}

export interface DesktopDeps {
  settings: SettingsStore;
  /** The host listens for envelopes, not flat events: the bus stamps each one's privacy from its scope. */
  bus: MessageBus;
  /** The approval store, read only. */
  approvals: {
    getApproval(id: string): Promise<Approval | undefined>;
    pendingApprovals(): Promise<{ id: string }[]>;
  };
  /** What is running now: runs only (Claude Code in a terminal is not ours to stop). */
  runningRuns(): Promise<number>;
  threads: { getThread(id: string): Promise<{ title: string } | undefined> };
  scopes: ScopeResolver;
  /** The Cockpit's preferences as kept by ui-state "prefs". */
  prefs(): Promise<unknown>;
  /** Pro's desktop extras, only while the licence unlocks them; null otherwise. */
  pro(): ProDesktop | null;
  /** The newest threads for the tray menu (DK4). Absent: the menu lists none. */
  recentThreads?: (limit: number) => Promise<{ id: string; title: string }[]>;
  now?: () => number;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * What the person set for a category: the "Desktop" option or not. While Do not disturb is on
 * (notifications.dnd: the switch, a timer or its hours, NT2), nothing reaches the desktop but an approval:
 * it still waits for a yes or a no.
 */
export function whereFor(prefs: unknown, category: Category, now: Date = new Date()): Where {
  const raw = (prefs as { prefs?: { notifications?: unknown } } | null)?.prefs?.notifications;
  const parsed = NotificationPrefs.safeParse(raw ?? {});
  if (!parsed.success) return 'toast';
  const where = parsed.data.categories[category] as Where;
  return dndActive(parsed.data.dnd, now) && category !== 'approvals' && where === 'desktop' ? 'toast' : where;
}

export class DesktopHost {
  private seq = 0;
  private notes: DesktopNotification[] = [];
  private cmds: DesktopCommand[] = [];
  private seen = new Set<string>();
  private started = new Map<string, number>();
  private hidden = false;
  private warming: string[] = [];
  private listener: Listener | null = null;
  private readonly now: () => number;
  /** Counts every change the shell should hear of at once; a held poll ends when it moves. */
  private epoch = 0;
  private readonly held = new Set<() => void>();

  constructor(private readonly deps: DesktopDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Something the shell should hear of now: a notification or command, the close choice, a count. */
  private wake(): void {
    this.epoch++;
    for (const release of [...this.held]) release();
  }

  start(): void {
    // Live only: what happened before Core started is not news. The shell shows a notification as this
    // machine (IB1 §7), so the bus would hand it a private scope's message; it is `privacy` that tells us
    // to say less, since the OS may mirror what it shows to another device.
    this.listener = this.deps.bus.listen(
      {
        name: 'desktop',
        access: 'service',
        reach: 'this_machine',
        topics: ['notification', 'approval.requested', 'approval.resolved', 'run.updated'],
        // Every message, in order: a run's start must come before its end.
        merge: 'off',
        maxQueue: 500,
      },
      (m) => {
        const e = toFlat(m);
        if (!e) return;
        // The window title counts requests waiting and the quit check counts runs working: when either may
        // have moved, a held poll answers now. A notification queued by this event wakes it itself, so the
        // answer already carries it; this wake is for the count alone, and comes after the event is handled.
        const counts =
          e.type === 'approval.resolved' || e.type === 'approval.requested' || e.type === 'run.updated';
        const queued = this.seq;
        // Not awaited: the time of the event is taken now, and a slow lookup does not hold the next one back.
        void this.on(e, this.now(), m.privacy === 'private')
          .catch((err: unknown) => log.warn({ err: (err as Error).message }, 'a desktop event failed'))
          .finally(() => {
            if (counts && this.seq === queued) this.wake();
          });
      },
    );
  }

  stop(): void {
    this.listener?.unsubscribe();
    this.listener = null;
    // A held question does not outlive Core.
    for (const release of [...this.held]) release();
  }

  /* ---- what the window does when closed ----------------------------------- */

  async close(): Promise<CloseBehaviour> {
    const v = CloseBehaviour.safeParse(await this.deps.settings.get(CLOSE));
    return v.success ? v.data : 'ask';
  }

  async setClose(close: CloseBehaviour): Promise<void> {
    await this.deps.settings.set(CLOSE, close);
    this.changed('state');
    this.wake();
  }

  report(r: { visible: boolean; focused: boolean; warming?: string[] }): void {
    const before = `${this.hidden}|${this.warming.join(',')}`;
    this.hidden = !r.visible;
    this.warming = r.warming ?? [];
    if (before !== `${this.hidden}|${this.warming.join(',')}`) this.changed('state');
  }

  /** The window's state moved: the Cockpit asks Core again (IB1: desktop.changed). */
  private changed(what: 'state' | 'offer' | 'channel'): void {
    void this.deps.bus.publish({ type: 'desktop.changed', what }).catch(() => undefined);
  }

  isHidden(): boolean {
    return this.hidden;
  }

  /** Your own scheduled automations wait: hidden in the tray, and Pro's background mode is not on. */
  holdsSchedules(): boolean {
    return this.hidden && !(this.deps.pro()?.keepsJobsInBackground() ?? false);
  }

  async lastUpdate(): Promise<LastUpdate | null> {
    return (await this.deps.settings.get<LastUpdate>(LAST_UPDATE)) ?? null;
  }

  async updated(r: { from: string; to: string; notes: string | null }): Promise<void> {
    await this.deps.settings.set(LAST_UPDATE, { ...r, at: new Date(this.now()).toISOString() });
    this.changed('state');
  }

  async state(): Promise<DesktopState> {
    return {
      close: await this.close(),
      hidden: this.hidden,
      warming: this.warming,
      last_update: await this.lastUpdate(),
      pro: this.deps.pro() !== null,
    };
  }

  /* ---- the Cockpit's commands for the shell -------------------------------- */

  command(kind: DesktopCommandKind): void {
    if (kind === 'update.go_back' && !this.deps.pro())
      throw new AncileError({
        code: 'pro.feature_required',
        title: 'Going back to the previous version is part of NVX Ancile Pro',
        hint: 'Turn on Pro in Settings → This computer. Your data is backed up first whenever an older version is installed.',
        status: 402,
        errorClass: 'permanent',
        context: { feature: 'desktop' },
      });
    this.cmds.push({ seq: ++this.seq, command: kind });
    if (this.cmds.length > KEEP) this.cmds.shift();
    this.wake();
  }

  /* ---- the shell's look ------------------------------------------------------- */

  /**
   * What the shell needs. With `hold` (a long poll) the question waits, up to `hold.ms`, for something to
   * answer with, unless something already has changed since the shell's last answer (`hold.epoch` is not the
   * current one): the shell asks again as soon as it is answered, so nothing is ever waited out that was
   * already there. `signal` ends the wait when the shell hangs up.
   */
  async poll(
    after: number,
    countsOnly = false,
    hold?: { epoch: number; ms: number; signal?: AbortSignal | undefined },
  ): Promise<DesktopPoll> {
    // Core started again since the shell last looked: its cursor is ahead of ours.
    const from = after > this.seq ? 0 : after;
    if (hold && !countsOnly && hold.epoch === this.epoch) await this.holdFor(hold.ms, hold.signal);
    const epoch = this.epoch;
    const [approvals, runs, close] = await Promise.all([
      this.deps.approvals.pendingApprovals().then(
        (a) => a.length,
        () => 0,
      ),
      this.deps.runningRuns().catch(() => 0),
      this.close(),
    ]);
    return {
      seq: this.seq,
      notifications: countsOnly ? [] : this.notes.filter((n) => n.seq > from),
      commands: countsOnly ? [] : this.cmds.filter((c) => c.seq > from),
      close,
      approvals,
      runs,
      background: this.deps.pro()?.keepsJobsInBackground() ?? false,
      epoch,
    };
  }

  /**
   * The tray's list (DK4): the newest five threads. A private notebook's thread is named "Private thread"; if
   * Core cannot tell whether a thread is private, it is treated as private.
   */
  async tray(): Promise<DesktopTray> {
    const rows = (await this.deps.recentThreads?.(TRAY_THREADS).catch(() => [])) ?? [];
    const threads = await Promise.all(
      rows.slice(0, TRAY_THREADS).map(async (t) => {
        const priv = await this.hideBody(t.id);
        return { id: t.id, title: priv ? PRIVATE_THREAD_TITLE : clip(t.title, 80), private: priv };
      }),
    );
    const waiting = await this.deps.approvals.pendingApprovals().catch(() => []);
    return { threads, approval: waiting[0]?.id ?? null };
  }

  /** Resolves when something wakes the host, the time is up, the host stops or the shell hangs up. */
  private holdFor(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        this.held.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      signal?.addEventListener('abort', done, { once: true });
      this.held.add(done);
    });
  }

  /** A button on a notification (Pro). Refused in the free build, for a critical request, or one already answered. */
  async approvalAction(id: string, action: 'approve' | 'deny'): Promise<{ status: string }> {
    const pro = this.deps.pro();
    if (!pro)
      throw new AncileError({
        code: 'pro.feature_required',
        title: 'Answering from a notification is part of NVX Ancile Pro',
        hint: 'Open the request in NVX Ancile to answer it, or turn on Pro in Settings → This computer.',
        status: 402,
        errorClass: 'permanent',
        context: { feature: 'desktop' },
      });
    // Whatever Pro does, a critical request is only ever answered in the app.
    const a = await this.deps.approvals.getApproval(id);
    if (!a) throw notFound('That request');
    if (a.tier === 'critical')
      throw new AncileError({
        code: 'desktop.critical_in_app',
        title: 'A critical request can only be answered in NVX Ancile',
        hint: 'Open the request in the app to read what it will do, then decide there.',
        status: 403,
        errorClass: 'permanent',
      });
    if (a.status !== 'pending')
      throw new AncileError({
        code: 'desktop.already_answered',
        title: 'That request was already answered',
        hint: 'Nothing more to do.',
        status: 409,
        errorClass: 'permanent',
      });
    return pro.decideFromNotification(id, action);
  }

  /**
   * AB1: a run on the agents board that waits for you (a question, a merge decision, an interruption, a stall). The
   * words are the board's own (`noticeFor`), which names nothing from a private notebook. It follows the
   * "approvals" setting, since it is the same kind of thing: a run that cannot go on without you. Once per id.
   */
  async needsYou(n: { id: string; title: string; body: string | null; href: string }): Promise<void> {
    const prefs = await this.deps.prefs().catch(() => null);
    if (whereFor(prefs, 'approvals') !== 'desktop') return;
    this.push({ id: `fleet:${n.id}`, kind: 'notice', title: n.title, body: n.body, href: n.href });
  }

  /* ---- events to notifications --------------------------------------------- */

  private push(
    n: Omit<DesktopNotification, 'seq' | 'actions'> & { actions?: DesktopNotification['actions'] },
  ): void {
    if (this.seen.has(n.id)) return;
    this.seen.add(n.id);
    if (this.seen.size > KEEP * 5) this.seen = new Set([...this.seen].slice(-KEEP * 2));
    this.notes.push({ ...n, actions: n.actions ?? [], seq: ++this.seq });
    if (this.notes.length > KEEP) this.notes.shift();
    this.wake();
  }

  /** The thread is in a private notebook: say that something happened, not what. */
  private async hideBody(threadId: string | null): Promise<boolean> {
    if (!threadId) return false;
    try {
      return (await this.deps.scopes.effective({ threadId })).private;
    } catch {
      // Cannot tell: say nothing about the content.
      return true;
    }
  }

  /**
   * `t` is when the event arrived: reading prefs takes a moment, and a run's length must not include it.
   * `priv` is the bus's own stamp (from the message's scope, never from the sender): the OS may mirror
   * what a notification says to another device, so a private scope's says only that something needs you.
   */
  private async on(e: GlobalEvent, t: number, priv: boolean): Promise<void> {
    const prefs = await this.deps.prefs().catch(() => null);
    switch (e.type) {
      case 'approval.requested': {
        if (whereFor(prefs, 'approvals') !== 'desktop') return;
        const a = await this.deps.approvals.getApproval(e.approval_id);
        if (a?.status !== 'pending') return;
        const hide = priv || (await this.hideBody(a.thread_id));
        const pro = this.deps.pro();
        const actions = pro ? await pro.notificationActions({ id: a.id, tier: a.tier }).catch(() => []) : [];
        this.push({
          id: `approval:${a.id}`,
          kind: 'approval',
          title:
            a.tier === 'critical'
              ? 'A critical request needs your decision'
              : 'A request needs your go-ahead',
          body: hide ? null : clip(`${a.tool}: ${a.resource}`, 140),
          href: `/open/approval/${encodeURIComponent(a.id)}`,
          approval_id: a.id,
          actions,
        });
        return;
      }
      case 'run.updated': {
        if (e.status === 'queued' || e.status === 'running') {
          if (!this.started.has(e.run_id)) this.started.set(e.run_id, t);
          if (this.started.size > 500) this.started.delete(this.started.keys().next().value as string);
          return;
        }
        if (e.status === 'waiting_approval' || e.status === 'waiting_compute') return;
        const began = this.started.get(e.run_id);
        this.started.delete(e.run_id);
        if (began === undefined || t - began < LONG_RUN_MS || e.status === 'cancelled' || !e.thread_id)
          return;
        if (whereFor(prefs, 'runs') !== 'desktop') return;
        const hide = priv || (await this.hideBody(e.thread_id));
        const thread = hide ? undefined : await this.deps.threads.getThread(e.thread_id);
        this.push({
          id: `run:${e.run_id}`,
          kind: 'run',
          title: e.status === 'succeeded' ? 'An answer is ready' : 'An answer did not finish',
          body: thread ? clip(thread.title, 140) : null,
          href: `/t/${encodeURIComponent(e.thread_id)}`,
        });
        return;
      }
      case 'notification': {
        // Approvals and long runs have their own notifications above.
        if (!e.category || e.category === 'approvals' || e.category === 'runs') return;
        if (whereFor(prefs, e.category) !== 'desktop') return;
        this.push({
          id: `notice:${e.id}`,
          kind: 'notice',
          // A private scope's notice gives no title and no body: not the notebook's name, not a thread's, not a message's.
          title: priv ? PRIVATE_NOTICE : e.title,
          body: priv || !e.body ? null : clip(e.body, 140),
          href: e.action?.href ?? '/',
        });
        return;
      }
      default:
        return;
    }
  }
}

/**
 * For the Cockpit: GET/PUT the close choice, the last update, and commands for the shell. With `follow`, the
 * Follow a checkout setting too (system/follow.ts; main.ts is at its line limit, so it is mounted from here).
 */
export function desktopRoutes(host: DesktopHost, follow?: { dataDir: string; desktop: boolean }) {
  const r = new Hono<AppEnv>();
  if (follow) r.route('/', followRoutes(follow));
  r.get('/system/desktop', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json(await host.state());
  });
  r.put('/system/desktop', async (c) => {
    const req = await body(c, DesktopPatch);
    await host.setClose(req.close);
    return c.json(await host.state());
  });
  r.post('/system/desktop/command', async (c) => {
    const req = await body(c, DesktopCommandRequest);
    host.command(req.command);
    return c.json({ queued: req.command }, 202);
  });
  return r;
}

/** For the desktop shell only (service token). */
export function desktopInternalRoutes(host: DesktopHost) {
  const r = new Hono<AppEnv>();
  r.get('/desktop/poll', async (c) => {
    const after = Number(c.req.query('after') ?? 0);
    c.header('cache-control', 'no-store');
    // epoch and wait (seconds): a long poll. Without an epoch there is nothing to compare, so it is answered at once.
    const epochRaw = c.req.query('epoch');
    const epoch = epochRaw === undefined || epochRaw === '' ? Number.NaN : Number(epochRaw);
    const wait = Math.min(Number(c.req.query('wait') ?? 0), DESKTOP_HOLD_MAX_S);
    const hold =
      Number.isFinite(epoch) && Number.isFinite(wait) && wait > 0
        ? { epoch: Math.floor(epoch), ms: wait * 1000, signal: c.req.raw.signal }
        : undefined;
    // counts=1: only the numbers (the quit check), leaving what is queued for the next regular poll.
    return c.json(
      await host.poll(
        Number.isFinite(after) && after > 0 ? Math.floor(after) : 0,
        c.req.query('counts') === '1',
        hold,
      ),
    );
  });
  r.get('/desktop/tray', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json(await host.tray());
  });
  r.put('/desktop/close', async (c) => {
    await host.setClose((await body(c, DesktopCloseReport)).close);
    return c.json({ ok: true });
  });
  r.post('/desktop/window', async (c) => {
    host.report(await body(c, DesktopWindowReport));
    return c.json({ ok: true });
  });
  r.post('/desktop/updated', async (c) => {
    await host.updated(await body(c, DesktopUpdatedReport));
    return c.json({ ok: true });
  });
  r.post('/desktop/approval-action', async (c) => {
    const req = await body(c, DesktopApprovalAction);
    return c.json(await host.approvalAction(req.approval_id, req.action));
  });
  return r;
}
