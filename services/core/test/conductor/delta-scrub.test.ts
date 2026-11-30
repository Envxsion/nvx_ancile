/**
 * QF15f (security review 2): a secret never reaches the event log in a text or reasoning delta, even when
 * the stream cuts it in half, and a reasoning part is masked in what is stored.
 */
import { describe, expect, it } from 'vitest';
import { maskReasoning, ScrubbingBatcher } from '../../src/conductor/deltaBatcher';

const KEY = 'sk-proj-LIVELABCANARY7Q2xVb9rT4mK8nW3pL6sD1fH5jZ0cY';

function run(chunks: string[], ms = 0, kind: 'text.delta' | 'reasoning.delta' = 'text.delta') {
  const rows: { type: string; delta: string }[] = [];
  const b = new ScrubbingBatcher(
    async (e) => {
      rows.push({ type: e.type, delta: (e as { delta: string }).delta });
    },
    'm1',
    ms,
  );
  return { b, rows, chunks, kind };
}

describe('the delta batcher scrubs before it emits', () => {
  it('masks a key that arrives in pieces, never emitting any part of it', async () => {
    const { b, rows } = run([]);
    const text = `Here is the key you asked for: ${KEY} and that is all. ${'x'.repeat(40)}`;
    // Cut the stream every 7 characters, so the key is split across many pushes.
    for (let i = 0; i < text.length; i += 7) b.push('text.delta', text.slice(i, i + 7));
    await b.flush();
    const sent = rows.map((r) => r.delta).join('');
    expect(sent).not.toContain('LIVELABCANARY');
    expect(sent).not.toContain('sk-proj-LIVE');
    expect(sent).toContain('Here is the key you asked for:');
    expect(sent).toContain('and that is all.');
    for (const r of rows) expect(KEY.includes(r.delta) && r.delta.length > 6).toBe(false);
  });

  it('masks a key cut in half across a timed flush', async () => {
    const { b, rows } = run([], 5);
    b.push('text.delta', 'first words ');
    b.push('text.delta', `then ${KEY.slice(0, 20)}`);
    await new Promise((r) => setTimeout(r, 30));
    b.push('text.delta', `${KEY.slice(20)} done`);
    await b.flush();
    const sent = rows.map((r) => r.delta).join('');
    expect(sent).not.toContain('LIVELABCANARY');
    expect(sent).not.toContain(KEY.slice(20, 40));
  });

  it('masks reasoning deltas too', async () => {
    const { b, rows } = run([]);
    b.push('reasoning.delta', `I should use ${KEY} for this`);
    await b.flush();
    expect(rows.map((r) => r.delta).join('')).not.toContain('LIVELABCANARY');
    expect(rows.every((r) => r.type === 'reasoning.delta')).toBe(true);
  });

  it('keeps ordinary text whole and in order', async () => {
    const { b, rows } = run([]);
    const text = 'One line.\nTwo lines with const STORAGE_KEY = "ancile_theme_v2";\n'.repeat(5);
    for (let i = 0; i < text.length; i += 11) b.push('text.delta', text.slice(i, i + 11));
    await b.flush();
    expect(rows.map((r) => r.delta).join('')).toBe(text);
  });

  it('holds back an unfinished private key block until it ends', async () => {
    const { b, rows } = run([]);
    b.push('text.delta', 'x'.repeat(300) + '\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow');
    b.push('text.delta', 'IBAAKCAQEA1234567890abcdef\n' + 'y'.repeat(300));
    await b.flush();
    const sent = rows.map((r) => r.delta).join('');
    expect(sent).not.toContain('MIIEow');
    expect(sent).not.toContain('1234567890abcdef');
  });
});

describe('reasoning parts are masked in what is stored', () => {
  it('masks a reasoning part and leaves a clean one alone', () => {
    const parts = [
      { type: 'reasoning', text: `use ${KEY}` },
      { type: 'reasoning', text: 'plain thinking' },
    ];
    const r = maskReasoning(parts);
    expect(r.hit).toBe(true);
    expect((r.parts[0] as { text: string }).text).not.toContain('LIVELABCANARY');
    expect(r.parts[1]).toBe(parts[1]);
  });
});

describe('the first words are not held back', () => {
  it('emits prose up to its last space at the first timed flush', async () => {
    const { b, rows } = run([], 5);
    const text = 'Hello there, this is a short answer that ends mid wo';
    for (let i = 0; i < text.length; i += 3) b.push('text.delta', text.slice(i, i + 3));
    await new Promise((r) => setTimeout(r, 30));
    expect(rows.map((r) => r.delta).join('')).toBe('Hello there, this is a short answer that ends mid ');
    await b.flush();
    expect(rows.map((r) => r.delta).join('')).toBe(text);
  });

  it('never emits a Bearer token split mid-token across flushes', async () => {
    const { b, rows } = run([], 5);
    const tok = 'abcDEF123456ghiJKL789012mnoPQR';
    b.push('text.delta', `Send Authorization: Bearer ${tok.slice(0, 11)}`);
    await new Promise((r) => setTimeout(r, 30));
    b.push('text.delta', `${tok.slice(11)} and then more text follows here`);
    await new Promise((r) => setTimeout(r, 30));
    await b.flush();
    const sent = rows.map((r) => r.delta).join('');
    expect(sent).not.toContain(tok.slice(0, 11));
    expect(sent).not.toContain(tok.slice(11, 20));
    expect(sent).toContain('and then more text');
  });
});
