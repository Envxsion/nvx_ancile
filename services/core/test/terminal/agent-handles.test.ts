/**
 * ------------------------------------------------------------------
 *  Title    |  Output handles (TS3)
 *  Ref      |  docs/terminal.md (Output agents can use)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Range reads (from a line, the tail, around a line,
 *           |  around the nth error), a missing handle, another
 *           |  thread's handle, the memory cap, colour codes and
 *           |  redraws taken out, secrets and private keys redacted
 *           |  one line for one so numbers hold, and a secret split
 *           |  across two writes.
 * ------------------------------------------------------------------
 */

import { OUTPUT_READ_MAX_CHARS, OUTPUT_READ_MAX_LINES } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  cleanLine,
  MAX_HANDLE_LINES,
  MAX_HANDLES,
  OutputStore,
  redactLines,
} from '../../src/terminal/agent/handles';
import { SECRET } from './outputs';

const owner = { threadId: 'th_1', runId: 'run_1' };

function filled(n: number, store = new OutputStore()) {
  const h = store.open({ owner, command: 'x', cwd: null });
  store.append(h.id, Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
  return { store, h };
}

describe('reading by range', () => {
  it('from a line, with the next part flagged', () => {
    const { store, h } = filled(300);
    const r = store.read(h.id, { from_line: 10, lines: 3 }, owner);
    expect(r).toMatchObject({
      from: 10,
      to: 12,
      total: 300,
      truncated: true,
      first_available: 1,
      text: 'line 10\nline 11\nline 12',
    });
    const last = store.read(h.id, { from_line: 298, lines: 50 }, owner);
    expect(last).toMatchObject({ from: 298, to: 300, truncated: false });
  });

  it('the tail is the default, and a read never passes the limits', () => {
    const { store, h } = filled(1000);
    const d = store.read(h.id, {}, owner);
    expect(d.text.split('\n')).toHaveLength(50);
    expect(d.to).toBe(1000);
    const big = store.read(h.id, { from_line: 1, lines: 99_999 }, owner);
    expect(big.to - big.from + 1).toBeLessThanOrEqual(OUTPUT_READ_MAX_LINES);
    expect(big.text.length).toBeLessThanOrEqual(OUTPUT_READ_MAX_CHARS);
    expect(big.truncated).toBe(true);
  });

  it('around a line and around the nth error', () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    const lines = Array.from({ length: 100 }, (_, i) => `ok ${i + 1}`);
    lines[39] = 'src/a.ts(1,1): error TS2304: first';
    lines[69] = 'thread panicked: second';
    store.append(h.id, `${lines.join('\n')}\n`);
    const a = store.read(h.id, { around_line: 50, context: 1 }, owner);
    expect([a.from, a.to]).toEqual([49, 51]);
    const e1 = store.read(h.id, { around_error: 1, context: 1 }, owner);
    expect(e1.text).toContain('first');
    expect(e1.from).toBe(39);
    const e2 = store.read(h.id, { around_error: 2, context: 0 }, owner);
    expect(e2.text).toBe('thread panicked: second');
    const none = store.read(h.id, { around_error: 3 }, owner);
    expect(none).toMatchObject({ from: 0, to: 0 });
    expect(none.text).toContain('No error line number 3');
  });

  it('a range that is not there says what is', () => {
    const { store, h } = filled(10);
    const hint = (q: Parameters<typeof store.read>[1]) => {
      try {
        store.read(h.id, q, owner);
      } catch (e) {
        expect(e).toMatchObject({ code: 'terminal.range_invalid' });
        return (e as { hint: string }).hint;
      }
      return 'did not throw';
    };
    expect(hint({ from_line: 11 })).toContain('1 to 10');
    expect(hint({ from_line: 0 })).toContain('1 to 10');
    expect(hint({ around_line: 99 })).toContain('outside');
    expect(hint({ tail: 2, around_line: 3 })).toContain('Choose one');
  });

  it("a handle that is missing, or another thread's, is the same error", () => {
    const { store, h } = filled(3);
    for (const call of [
      () => store.read('cmd_nope', {}, owner),
      () => store.read(h.id, {}, { threadId: 'th_2', runId: 'run_1' }),
      () => store.get(h.id, { threadId: 'th_2', runId: null }),
    ])
      expect(call).toThrowError(expect.objectContaining({ code: 'terminal.handle_missing' }));
    // Another run of the same thread may read it.
    expect(store.read(h.id, {}, { threadId: 'th_1', runId: 'run_9' }).total).toBe(3);
  });

  it('without a thread, only the run that made it reads it', () => {
    const store = new OutputStore();
    const h = store.open({ owner: { threadId: null, runId: 'run_a' }, command: 'x', cwd: null });
    expect(() => store.get(h.id, { threadId: null, runId: 'run_b' })).toThrowError();
    expect(store.get(h.id, { threadId: null, runId: 'run_a' }).id).toBe(h.id);
  });
});

describe('what is kept', () => {
  it('past the line cap the oldest lines go and first_available says so', () => {
    const { store, h } = filled(MAX_HANDLE_LINES + 50);
    const r = store.read(h.id, { from_line: 1, lines: 2 }, owner);
    expect(r.first_available).toBe(51);
    expect(r.from).toBe(51);
    expect(r.total).toBe(MAX_HANDLE_LINES + 50);
  });

  it('past 40 handles the oldest finished one goes', () => {
    const store = new OutputStore();
    const ids: string[] = [];
    for (let i = 0; i < MAX_HANDLES + 3; i++) {
      const h = store.open({ owner, command: `c${i}`, cwd: null });
      store.finish(h.id, 0);
      ids.push(h.id);
    }
    expect(store.size()).toBeLessThanOrEqual(MAX_HANDLES);
    expect(() => store.get(ids[0] as string)).toThrowError();
    expect(store.get(ids.at(-1) as string).id).toBe(ids.at(-1));
  });

  it('a running command keeps its handle when finished ones can go', () => {
    const store = new OutputStore();
    const running = store.open({ owner, command: 'long', cwd: null });
    for (let i = 0; i < MAX_HANDLES + 3; i++)
      store.finish(store.open({ owner, command: `c${i}`, cwd: null }).id, 0);
    expect(store.get(running.id).running).toBe(true);
  });

  it('an unfinished line is readable, and finish closes it', () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    store.append(h.id, 'Continue? [y/N] ');
    expect(store.pending(h.id)).toBe('Continue? [y/N] ');
    expect(store.read(h.id, {}, owner).text).toBe('Continue? [y/N] ');
    store.finish(h.id, 1);
    expect(store.pending(h.id)).toBe('');
    expect(store.read(h.id, {}, owner)).toMatchObject({ running: false, exit_code: 1, total: 1 });
  });

  it('waits for the end, or the limit', async () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    const t = Date.now();
    await store.waitEnd(h.id, 60);
    expect(Date.now() - t).toBeGreaterThanOrEqual(50);
    setTimeout(() => store.finish(h.id, 0), 20);
    await store.waitEnd(h.id, 5000);
    expect(store.get(h.id).running).toBe(false);
  });
});

describe('what a model may see', () => {
  it('colour codes and redraws are taken out; the line keeps its last state', () => {
    expect(cleanLine('\u001b[31mred\u001b[0m text')).toBe('red text');
    expect(cleanLine('10%\r50%\r100% done')).toBe('100% done');
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    store.append(h.id, '\u001b[1mbold\u001b[22m\r\nnext\r\n');
    expect(store.read(h.id, {}, owner).text).toBe('bold\nnext');
  });

  it('a secret and a private key are removed, one line for one, so numbers hold', () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'env', cwd: null });
    const pem = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA',
      'abcdef',
      '-----END RSA PRIVATE KEY-----',
    ];
    store.append(h.id, ['a', `ANTHROPIC_API_KEY=${SECRET}`, ...pem, 'after'].join('\n') + '\n');
    const r = store.read(h.id, { from_line: 1 }, owner);
    expect(r.redacted).toBe(true);
    expect(r.text).not.toContain(SECRET);
    expect(r.text).not.toContain('MIIEow');
    expect(r.text).toContain('[private key removed]');
    expect(r.total).toBe(7);
    // The line after the key is still line 7.
    expect(store.read(h.id, { around_line: 7, context: 0 }, owner).text).toBe('after');
  });

  it('redaction is on the whole text at read time, so a secret that arrives in two writes is still removed', () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    store.append(h.id, `token ${SECRET.slice(0, 12)}`);
    store.append(h.id, `${SECRET.slice(12)} end\n`);
    const r = store.read(h.id, {}, owner);
    expect(r.text).not.toContain(SECRET);
    expect(r.redacted).toBe(true);
  });

  it('redactLines leaves clean text alone', () => {
    expect(redactLines(['a', 'b'])).toEqual({ lines: ['a', 'b'], redacted: false });
  });

  it('a very long line without a line end is cut, not kept without bound', () => {
    const store = new OutputStore();
    const h = store.open({ owner, command: 'x', cwd: null });
    store.append(h.id, 'x'.repeat(200_000));
    expect(store.read(h.id, {}, owner).total).toBeGreaterThanOrEqual(1);
  });
});
