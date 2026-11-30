/**
 * QF15h item 6: the batcher never splits a label from its value (second security review, 16 Nov).
 * Goes through ScrubbingBatcher with a timed flush, the way the stream does.
 */
import { describe, expect, it } from 'vitest';
import { ScrubbingBatcher } from '../../src/conductor/deltaBatcher';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function stream(chunks: string[], gap = 25): Promise<string[]> {
  const rows: string[] = [];
  const b = new ScrubbingBatcher(async (e) => void rows.push((e as { delta: string }).delta), 'm1', 5);
  for (const c of chunks) {
    b.push('text.delta', c);
    await sleep(gap);
  }
  await b.flush();
  return rows;
}

describe('a label at the start of the held text keeps its value with it', () => {
  it('Authorization: Bearer <token> in four pieces', async () => {
    const rows = await stream([
      'Use this. Authorization: ',
      'Bearer ',
      'abcDEF123456ghiJKL789012mnoPQR and then more words ',
      'follow',
    ]);
    const sent = rows.join('');
    expect(sent).not.toContain('abcDEF123456');
    expect(sent).not.toContain('ghiJKL789012');
    expect(sent).toContain('and then more words');
  });

  it('Here: password: <value> in three pieces', async () => {
    const rows = await stream(['Here: ', 'password: ', 'Tr0ub4dorX9qz and the ', 'rest']);
    const sent = rows.join('');
    expect(sent).not.toContain('Tr0ub4dor');
    expect(sent).toContain('and the');
  });

  it('a value on the line after the label', async () => {
    const rows = await stream(['password:\n', '  Tr0ub4dorX9qz-hunter', ' and more words follow here']);
    const sent = rows.join('');
    expect(sent).not.toContain('Tr0ub4dor');
  });

  it('a label ending in = at the start, value later', async () => {
    const rows = await stream(['API_TOKEN=', 'abcd1234efgh5678ijkl', ' ok then']);
    expect(rows.join('')).not.toContain('abcd1234efgh');
  });
});

describe('a long run without a space does not split a vendor key', () => {
  it('backs off before a key prefix near the cut', async () => {
    const key = 'sk-proj-LIVELABCANARY7Q2xVb9rT4mK8nW3pL6sD1fH5jZ0cY';
    const text = `${'a'.repeat(40_100)}.${key}${'b'.repeat(150)}`;
    const rows: string[] = [];
    const b = new ScrubbingBatcher(async (e) => void rows.push((e as { delta: string }).delta), 'm1', 5);
    // Feed so that the 40,000-character cut lands inside the key.
    b.push('text.delta', text.slice(0, 40_100 + 21));
    await sleep(25);
    b.push('text.delta', text.slice(40_100 + 21));
    await sleep(25);
    await b.flush();
    const sent = rows.join('');
    expect(sent).not.toContain('LIVELABCANARY');
    expect(sent).not.toContain('Vb9rT4mK8nW3');
  });
});

describe('ordinary text still flows', () => {
  it('a sentence with the word password in it is emitted whole', async () => {
    const rows = await stream([
      'Please reset your password ',
      'from the settings page. ',
      'Then sign in again.',
    ]);
    expect(rows.join('')).toBe('Please reset your password from the settings page. Then sign in again.');
  });
});
