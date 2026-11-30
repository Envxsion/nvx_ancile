/**
 * ------------------------------------------------------------------
 *  Title    |  Waking a thread when a message arrives
 *  Ref      |  AM1 · design note: agent mail rule 6 · outbox/consume.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  By default a message waits for the recipient's next
 *           |  turn. A thread that has "May be woken by messages" on,
 *           |  while its autonomy is Auto, starts a turn when one
 *           |  arrives, so the work goes on without the person.
 *  How      |  A consumer of the bus topic `thread.mail.sent`. Per
 *           |  message, once (the bus's applyOnce, keyed by the mail
 *           |  id), it wakes only when: the thread is there, its
 *           |  switch is on, its autonomy resolves to Auto (read now,
 *           |  from the thread outwards), no turn is already running
 *           |  in it, and the message is still waiting. The turn is
 *           |  started as an unattended automation: base.cedar makes
 *           |  anything with side effects ask for a deliberate yes, so
 *           |  a woken thread cannot answer a message by sending more
 *           |  without the person, and the loop guard stops the rest.
 *  Note     |  Waking never skips a limit: the run is an ordinary turn
 *           |  under the thread's budget and the scope's caps. A thread
 *           |  that is busy keeps the message for its next turn. A
 *           |  failure to wake is logged and not retried: the message
 *           |  is still waiting, and nothing is lost.
 *           |  TODO(phase-5): a message that arrives while a turn is
 *           |  running does not wake the thread when that turn ends;
 *           |  it waits for the next turn the person starts.
 * ------------------------------------------------------------------
 */

import type { AutonomyInput, AutonomyResolution, ThreadMailSent } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { MailThread } from './service';
import type { MailStore } from './store';

const log = logFor('mail');

/** The one line the woken turn answers. Fixed words: it says what happened, and asks for nothing. */
export const WAKE_LINE =
  'A message arrived from another thread. Read it, and go on only with what you were asked to do here.';

export type WakeOutcome = 'woke' | 'gone' | 'off' | 'not_auto' | 'busy' | 'failed';

export interface WakeDeps {
  store: Pick<MailStore, 'get' | 'once'>;
  threads: { get(id: string): Promise<MailThread | undefined> };
  autonomy: { for(input: AutonomyInput): Pick<AutonomyResolution, 'tier'> };
  /** Does the scope this thread runs in keep its data on this computer? A throw counts as yes. */
  keepsLocal(s: { threadId: string; notebookId: string | null }): Promise<boolean>;
  /** A turn is already running in this thread. */
  busy(threadId: string): Promise<boolean>;
  /** Start the turn: an unattended automation, answering WAKE_LINE. */
  start(thread: MailThread, mailId: string): Promise<void>;
}

export class MailWaker {
  /** What each wake came to, by outcome (for Health and the tests). */
  readonly counts: Record<WakeOutcome, number> = {
    woke: 0,
    gone: 0,
    off: 0,
    not_auto: 0,
    busy: 0,
    failed: 0,
  };

  constructor(private readonly deps: WakeDeps) {}

  /** The bus handler for `thread.mail.sent`. Never throws: a message that cannot wake its thread waits. */
  async onSent(payload: ThreadMailSent): Promise<WakeOutcome | 'again'> {
    try {
      const done = await this.deps.store.once('mail:wake', payload.mail_id, () =>
        this.decide(payload.mail_id),
      );
      return done.applied ? done.value : 'again';
    } catch (err) {
      this.counts.failed += 1;
      log.warn(
        { err, mail_id: payload.mail_id },
        'a message could not wake its thread; it waits for the next turn',
      );
      return 'failed';
    }
  }

  private async decide(mailId: string): Promise<WakeOutcome> {
    const out = await this.judge(mailId);
    this.counts[out] += 1;
    return out;
  }

  private async judge(mailId: string): Promise<WakeOutcome> {
    const { store, threads, autonomy } = this.deps;
    const m = await store.get(mailId);
    if (m?.kind !== 'mail' || m.state !== 'waiting') return 'gone';
    const t = await threads.get(m.to_thread_id);
    if (!t) return 'gone';
    if (t.settings.mail_wake !== true) return 'off';
    const priv = await this.deps.keepsLocal({ threadId: t.id, notebookId: t.notebook_id }).catch(() => true);
    const tier = autonomy.for({ threadId: t.id, notebookId: t.notebook_id, private: priv }).tier;
    if (tier !== 'auto') return 'not_auto';
    if (await this.deps.busy(t.id)) return 'busy';
    try {
      await this.deps.start(t, mailId);
      return 'woke';
    } catch (err) {
      // Another turn won the thread a moment ago: the message waits for the next one.
      if (err && typeof err === 'object' && (err as { code?: unknown }).code === 'run.already_running')
        return 'busy';
      log.warn({ err, mail_id: mailId, thread_id: t.id }, 'a thread could not be woken; the message waits');
      return 'failed';
    }
  }
}
