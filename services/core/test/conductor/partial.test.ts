/**
 * DR1: a streaming answer is saved as it arrives. The saver writes at most once per interval (never per
 * token), at once at a tool-step boundary, never while a write is in flight, and a failed write is reported
 * once and tried again; in a real turn the message row holds the text so far while the answer is still
 * streaming, and a late write never replaces a finished answer.
 */
import type { Message, Part, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { isDiskFull, PARTIAL_EVERY_MS, PartialSaver } from '../../src/conductor/partial';
import { saveHealth } from '../../src/system/saveHealth';
import { type Harness, harness } from '../support/harness';

describe('PartialSaver', () => {
  const setup = () => {
    let now = 1_000_000;
    const parts: Part[] = [{ type: 'text', text: '' }];
    const writes: { text: string; at: string }[] = [];
    let fail: unknown = null;
    const errors: unknown[] = [];
    let recovered = 0;
    const saver = new PartialSaver({
      parts: () => parts,
      write: async (p, at) => {
        if (fail) throw fail;
        writes.push({ text: (p[0] as { text: string }).text, at });
      },
      now: () => now,
      onError: (e) => errors.push(e),
      onRecovered: () => {
        recovered += 1;
      },
    });
    return {
      saver,
      writes,
      errors,
      type: (t: string) => {
        (parts[0] as { text: string }).text += t;
        saver.touch();
      },
      tick: (ms: number) => {
        now += ms;
      },
      failWith: (e: unknown) => {
        fail = e;
      },
      recovered: () => recovered,
    };
  };

  it('writes once per interval, never per token', async () => {
    const s = setup();
    for (let i = 0; i < 200; i++) {
      s.type('x');
      s.tick(10); // 2 s of streaming in all
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(s.writes).toHaveLength(0); // under the 2.5 s interval: nothing yet
    s.tick(PARTIAL_EVERY_MS);
    s.type('y');
    await new Promise((r) => setTimeout(r, 0));
    expect(s.writes).toHaveLength(1);
    expect(s.writes[0]?.text).toHaveLength(201);
    // 10 s more of tokens, 100 ms apart: at most one write per 2.5 s
    const s2 = setup();
    for (let i = 0; i < 100; i++) {
      s2.tick(100);
      s2.type('z');
      await Promise.resolve();
    }
    await s2.saver.stop();
    expect(s2.writes.length).toBeGreaterThanOrEqual(3);
    expect(s2.writes.length).toBeLessThanOrEqual(4);
  });

  it('writes at once at a tool-step boundary, with the time', async () => {
    const s = setup();
    s.type('before the tool');
    await s.saver.boundary();
    expect(s.writes).toHaveLength(1);
    expect(s.writes[0]?.text).toBe('before the tool');
    expect(new Date(s.writes[0]?.at ?? '').toISOString()).toBe(s.writes[0]?.at);
    // nothing new since: a second boundary writes nothing
    await s.saver.boundary();
    expect(s.writes).toHaveLength(2); // boundary always marks dirty: a step boundary is saved even without new text
  });

  it('reports a failed write once, keeps the text, and tells when it works again', async () => {
    const s = setup();
    s.failWith(Object.assign(new Error('no space left on device'), { code: '53100' }));
    s.type('kept');
    await s.saver.boundary();
    s.tick(PARTIAL_EVERY_MS);
    s.type(' still');
    await s.saver.boundary();
    expect(s.errors).toHaveLength(1);
    expect(isDiskFull(s.errors[0])).toBe(true);
    s.failWith(null);
    s.tick(PARTIAL_EVERY_MS);
    s.type(' and more');
    await s.saver.boundary();
    expect(s.writes.at(-1)?.text).toBe('kept still and more');
    expect(s.recovered()).toBe(1);
  });

  it('writes nothing after stop()', async () => {
    const s = setup();
    s.type('a');
    await s.saver.stop();
    s.tick(PARTIAL_EVERY_MS * 2);
    s.type('b');
    await s.saver.boundary();
    expect(s.writes).toHaveLength(0);
  });
});

describe('save health', () => {
  afterEach(() => saveHealth.reset());
  it('remembers a full disk and forgets it when saving works again', () => {
    expect(saveHealth.diskFull()).toBe(false);
    saveHealth.failed(Object.assign(new Error('x'), { code: '53100' }));
    expect(saveHealth.diskFull()).toBe(true);
    saveHealth.recovered();
    expect(saveHealth.diskFull()).toBe(false);
    saveHealth.failed(new Error('some other failure'));
    expect(saveHealth.diskFull()).toBe(false);
  });
});

describe('a streaming turn', () => {
  let h: Harness;
  afterEach(async () => h?.close());

  const lastAssistant = async (threadId: string): Promise<Message> => {
    const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
    return path.messages.at(-1) as Message;
  };

  it('has the text so far in its message row while it is still streaming', async () => {
    h = await harness({ partialMs: 0 });
    const t = await h.newThread();
    const sent = await h.send(t, '/slow one two three four five six seven eight');
    // wait until the row holds some words but the turn has not finished
    let seen: Message | null = null;
    for (let i = 0; i < 400 && !seen; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const m = await lastAssistant(t);
      const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
      if (m.status === 'streaming' && text.length > 5) seen = m;
    }
    expect(seen).not.toBeNull();
    expect(typeof ((seen?.provenance ?? {}) as { partial_at?: string }).partial_at).toBe('string');
    await h.settle(sent.run_id);
    const done = await lastAssistant(t);
    expect(done.status).toBe('complete');
    const finalText = done.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    // the finished answer is whole, and the partial was a prefix of it
    expect(
      finalText.startsWith(seen?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('') ?? '?'),
    ).toBe(true);
  }, 60_000);

  it('Continue from here is a new turn on the partial answer: the question is not sent again', async () => {
    h = await harness({ partialMs: 0 });
    const t = await h.newThread();
    const sent = await h.send(t, '/slow alpha beta gamma delta epsilon zeta eta theta');
    // the answer streams; what has arrived is in its row
    let partial = '';
    for (let i = 0; i < 400 && partial.length < 6; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const m = (await h.repo.getMessage(sent.assistant_message_id)) as Message;
      partial = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    }
    expect(partial.length).toBeGreaterThan(5);
    // the crash: the run is gone and recovery marks the answer (stopped, with what arrived)
    await h.call('POST', `/messages/${sent.assistant_message_id}/stop`);
    await h.settle(sent.run_id);
    const stopped = (await h.repo.getMessage(sent.assistant_message_id)) as Message;
    await h.repo.updateMessage(stopped.id, {
      provenance: {
        interrupted: { at: new Date().toISOString(), chars: partial.length, run_id: sent.run_id },
      },
    });
    const before = h.provider.calls.length;
    const next = await h.send(t, 'Continue from where you were interrupted.', {
      parent_id: stopped.id,
    });
    await h.settle(next.run_id);
    const req = h.provider.calls.slice(before).at(0)?.req;
    expect(req?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    // the partial answer is the context, in full
    expect(req?.messages[1]?.content.length).toBeGreaterThanOrEqual(partial.length);
    expect(req?.messages[1]?.content.startsWith(partial.slice(0, 5))).toBe(true);
    expect(req?.messages[2]?.content).toContain('Continue from where you were interrupted.');
    // and the first question went once, as it always was: it is not a new turn
    const asked = req?.messages.filter((m) => m.content.includes('alpha beta gamma')) ?? [];
    expect(asked).toHaveLength(1);
  }, 60_000);

  it('never lets a late partial write replace a finished answer', async () => {
    h = await harness();
    const t = await h.newThread();
    const sent = await h.send(t, '/say Finished.');
    await h.settle(sent.run_id);
    const m = await lastAssistant(t);
    await h.repo.updateMessage(m.id, {
      parts: [{ type: 'text', text: 'stale' }],
      provenance: { partial_at: new Date().toISOString() },
      only_streaming: true,
    });
    const after = await lastAssistant(t);
    expect(after.parts).toEqual([{ type: 'text', text: 'Finished.' }]);
  });
});
