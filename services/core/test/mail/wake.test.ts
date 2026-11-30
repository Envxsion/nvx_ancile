/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail: waking a thread
 *  Ref      |  AM1 · design note: agent mail rule 6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A message wakes its thread only when the thread's own
 *           |  switch is on and its autonomy is Auto, only when no turn
 *           |  is running, and only once per message.
 *  How      |  The real MailWaker over the in-memory mailbox, with the
 *           |  turn it would start recorded instead of run.
 * ------------------------------------------------------------------
 */

import type { AutonomyTier } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { MailWaker } from '../../src/mail/wake';
import { THREADS, world } from './support';

function waker(
  w: ReturnType<typeof world>,
  o: { tier?: AutonomyTier; busy?: boolean; fails?: unknown } = {},
) {
  const started: { thread: string; mail: string }[] = [];
  const asked: { threadId?: string | null; notebookId?: string | null; private?: boolean }[] = [];
  const waker = new MailWaker({
    store: w.store,
    threads: w.threads,
    autonomy: {
      for: (i) => {
        asked.push(i);
        return { tier: o.tier ?? 'auto' };
      },
    },
    keepsLocal: async (s) => w.keeps.has(s.threadId),
    busy: async () => o.busy ?? false,
    start: async (t, mail) => {
      if (o.fails) throw o.fails;
      started.push({ thread: t.id, mail });
    },
  });
  return { waker, started, asked };
}

const arrive = async (w: ReturnType<typeof world>, to = THREADS.writing) => {
  const r = await w.send(THREADS.drift, to, 'the figures changed');
  return { mail_id: r.mail_id, from_thread: THREADS.drift, to_thread: to };
};

const opt = (w: ReturnType<typeof world>, id: string, on: boolean) => {
  const t = w.threads.rows.get(id);
  if (t) w.threads.rows.set(id, { ...t, settings: { ...t.settings, mail_wake: on } });
};

describe('waking a thread', () => {
  it('starts a turn when the thread allows it and its autonomy is Auto', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const { waker: k, started } = waker(w);
    const msg = await arrive(w);
    expect(await k.onSent(msg)).toBe('woke');
    expect(started).toEqual([{ thread: THREADS.writing, mail: msg.mail_id }]);
  });

  it('does nothing by default: a message waits for the next turn', async () => {
    const w = world();
    const { waker: k, started } = waker(w);
    expect(await k.onSent(await arrive(w))).toBe('off');
    expect(started).toEqual([]);
    expect(w.store.rows[0]?.state).toBe('waiting');
  });

  it('does nothing when the switch is off, even in Auto', async () => {
    const w = world();
    opt(w, THREADS.writing, false);
    const { waker: k, started } = waker(w);
    expect(await k.onSent(await arrive(w))).toBe('off');
    expect(started).toEqual([]);
  });

  it('does nothing in Manual or Balanced, even with the switch on', async () => {
    for (const tier of ['manual', 'balanced'] as const) {
      const w = world();
      opt(w, THREADS.writing, true);
      const { waker: k, started } = waker(w, { tier });
      expect(await k.onSent(await arrive(w))).toBe('not_auto');
      expect(started).toEqual([]);
    }
  });

  it('reads the tier for the thread itself, from the thread outwards, with its privacy', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const { waker: k, asked } = waker(w);
    await k.onSent(await arrive(w));
    expect(asked).toEqual([{ threadId: THREADS.writing, notebookId: 'nbk_RESEARCH', private: false }]);
  });

  it('wakes once per message: the same message arriving again does nothing', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const { waker: k, started } = waker(w);
    const msg = await arrive(w);
    expect(await k.onSent(msg)).toBe('woke');
    expect(await k.onSent(msg)).toBe('again');
    expect(started).toHaveLength(1);
  });

  it('leaves the message waiting when a turn is already running', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const { waker: k, started } = waker(w, { busy: true });
    expect(await k.onSent(await arrive(w))).toBe('busy');
    expect(started).toEqual([]);
    expect(w.store.rows[0]?.state).toBe('waiting');
  });

  it('treats a turn that started a moment ago as busy, and any other failure as a wake that did not happen', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const raced = waker(w, { fails: Object.assign(new Error('x'), { code: 'run.already_running' }) });
    expect(await raced.waker.onSent(await arrive(w))).toBe('busy');
    const w2 = world();
    opt(w2, THREADS.writing, true);
    const broke = waker(w2, { fails: new Error('no model') });
    expect(await broke.waker.onSent(await arrive(w2))).toBe('failed');
    expect(w2.store.rows[0]?.state).toBe('waiting');
  });

  it('does not wake for a message that was already read, or a thread that is gone', async () => {
    const w = world();
    opt(w, THREADS.writing, true);
    const { waker: k, started } = waker(w);
    const msg = await arrive(w);
    await w.mail.take({ threadId: THREADS.writing, runId: 'r', userMessageId: 'm' });
    expect(await k.onSent(msg)).toBe('gone');
    const w2 = world();
    const k2 = waker(w2);
    const m2 = await arrive(w2);
    w2.threads.rows.delete(THREADS.writing);
    expect(await k2.waker.onSent(m2)).toBe('gone');
    expect(started).toEqual([]);
    expect(k2.started).toEqual([]);
  });
});
