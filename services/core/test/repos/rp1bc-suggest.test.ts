/**
 * RP1bc item 4 (Core side): a suggested resolution. On request a model advises a choice per conflicting part with a
 * one-line reason; code checks every field; the model never writes the file. A private notebook's repository only
 * ever reaches a model on this computer, or nothing is offered. Real git; the model is a fake.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConflictFile, ConflictSuggestion } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offlineUtility } from '../../src/gateway/offline-utility';
import { accessFor } from '../../src/http/localAuth';
import type { SuggestFn, SuggestInput } from '../../src/repos/extras';
import { promptParts, readAdvice } from '../../src/repos/suggest';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const lines = (xs: string[]) => `${xs.join('\n')}\n`;
const BASE = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const edit = (xs: string[], at: Record<number, string>) => xs.map((x, i) => at[i] ?? x);

async function conflict(extra: { main?: Record<number, string>; side?: Record<number, string> } = {}) {
  await fx.commit('a.txt', lines(BASE), 'base');
  sh(fx.work, 'switch', '-q', '-c', 'side');
  await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (side)', 7: 'eight (side)', ...extra.side })), 'side');
  sh(fx.work, 'switch', '-q', 'main');
  await fx.commit('a.txt', lines(edit(BASE, { 1: 'two (main)', 7: 'eight (main)', ...extra.main })), 'main');
  await fx.app().request(`/repos/${fx.id}/actions`, post({ op: 'merge', branch: 'side' }));
}

const read = async () => {
  const res = await fx.app().request(`/repos/${fx.id}/conflicts/file?path=a.txt`);
  return (await res.json()) as ConflictFile;
};
const suggest = async (digest?: string) => {
  const res = await fx
    .app()
    .request(`/repos/${fx.id}/conflicts/suggest`, post({ path: 'a.txt', ...(digest && { digest }) }));
  return {
    status: res.status,
    body: (await res.json()) as ConflictSuggestion & { error?: { code: string } },
  };
};

/** A fake model: records what it was asked and answers with what the test says. */
function fake(reply: string | null, over: { model?: string | null; local?: boolean } = {}) {
  const asked: SuggestInput[] = [];
  const fn: SuggestFn = async (input) => {
    asked.push(input);
    return reply === null
      ? null
      : { text: reply, model: over.model ?? 'fake-model', local: over.local ?? input.local };
  };
  return { fn, asked };
}
const advice = (...p: { part: number; take: string; reason: string }[]) => JSON.stringify({ parts: p });

describe('asking for advice', { timeout: 90_000 }, () => {
  it('returns a choice and a reason for each part, and writes nothing', async () => {
    await conflict();
    const m = fake(
      advice(
        { part: 1, take: 'theirs', reason: 'The other side states the same change more clearly.' },
        { part: 2, take: 'both', reason: 'Both lines are wanted.' },
      ),
    );
    fx.repos.extras.suggest = m.fn;
    fx.repos.extras.isPrivate = async () => false;
    const before = await readFile(join(fx.work, 'a.txt'), 'utf8');
    const { status, body } = await suggest((await read()).digest);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      available: true,
      reason: null,
      model: 'fake-model',
      local: false,
      parts: [
        { part: 0, take: 'theirs', reason: 'The other side states the same change more clearly.' },
        { part: 1, take: 'both', reason: 'Both lines are wanted.' },
      ],
    });
    // The model saw the parts with the names of the sides and a little of the text around, not the whole file.
    const asked = m.asked[0] as SuggestInput;
    expect(asked).toMatchObject({ path: 'a.txt', mine: 'main', theirs: 'side', local: false });
    expect(asked.parts[0]).toMatchObject({
      index: 0,
      mine: ['two (main)'],
      theirs: ['two (side)'],
      before: ['one'],
      after: ['three', 'four'],
    });
    // Nothing was written, staged or committed.
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toBe(before);
    expect((await fx.repos.status(fx.id)).operation).toBe('merge');
  });

  it('keeps only choices: a part that does not exist, an edit, or file text is dropped, and a reason is one short line', async () => {
    await conflict();
    const long = 'x'.repeat(400);
    fx.repos.extras.suggest = fake(
      JSON.stringify({
        parts: [
          { part: 1, take: 'mine', reason: `Line one.\nLine two with <b>markup</b> ${long}` },
          { part: 2, take: 'edit', reason: 'a model that wants to write the file', text: 'whole new file' },
          { part: 8, take: 'mine', reason: 'there is no part 8' },
          { part: 1, take: 'theirs', reason: 'a second answer for part 1 is ignored' },
          { part: 'one', take: 'mine', reason: 'not a number' },
        ],
      }),
    ).fn;
    fx.repos.extras.isPrivate = async () => false;
    const { body } = await suggest();
    expect(body.parts).toHaveLength(1);
    expect(body.parts[0]).toMatchObject({ part: 0, take: 'mine' });
    expect(body.parts[0]?.reason).not.toContain('\n');
    expect(body.parts[0]?.reason.length).toBeLessThanOrEqual(160);
  });

  it('says so, in words, when the model gave nothing usable, and when there is no model', async () => {
    await conflict();
    fx.repos.extras.isPrivate = async () => false;
    fx.repos.extras.suggest = fake('I would keep the second one.').fn;
    const junk = await suggest();
    expect(junk.body).toMatchObject({ available: false, parts: [] });
    expect(junk.body.reason).toMatch(/no usable advice/i);
    fx.repos.extras.suggest = fake(null).fn;
    const none = await suggest();
    expect(none.body).toMatchObject({ available: false, parts: [] });
    expect(none.body.reason).toMatch(/choose each part yourself/i);
    fx.repos.extras.suggest = null;
    expect((await suggest()).body.reason).toMatch(/no model is set up/i);
  });

  it('refuses a file that changed since it was read', async () => {
    await conflict();
    fx.repos.extras.suggest = fake(advice({ part: 1, take: 'mine', reason: 'x' })).fn;
    fx.repos.extras.isPrivate = async () => false;
    const { status, body } = await suggest('0000000000000000');
    expect(status).toBe(409);
    expect(body.error?.code).toBe('repo.conflict_changed');
  });
});

describe('a private notebook keeps its repository off cloud models', { timeout: 90_000 }, () => {
  it('asks only for a model on this computer, and offers nothing when there is none', async () => {
    await conflict();
    fx.repos.extras.isPrivate = async () => true;
    const local = fake(advice({ part: 1, take: 'mine', reason: 'Mine is newer.' }), { model: 'llama-local' });
    fx.repos.extras.suggest = local.fn;
    const ok = await suggest();
    expect(local.asked[0]?.local).toBe(true);
    expect(ok.body).toMatchObject({ available: true, local: true, model: 'llama-local' });
    // No local model could answer: nothing is offered, and the reason says why, never that a cloud model is needed.
    fx.repos.extras.suggest = fake(null).fn;
    const none = await suggest();
    expect(none.body.available).toBe(false);
    expect(none.body.reason).toMatch(/private notebook/i);
    expect(none.body.reason).toMatch(/on this computer/i);
  });

  it('treats a repository whose privacy cannot be told as private', async () => {
    await conflict();
    const m = fake(advice({ part: 1, take: 'mine', reason: 'x' }));
    fx.repos.extras.suggest = m.fn;
    fx.repos.extras.isPrivate = null;
    await suggest();
    expect(m.asked[0]?.local).toBe(true);
    fx.repos.extras.isPrivate = async () => {
      throw new Error('the lookup failed');
    };
    await suggest();
    expect(m.asked[1]?.local).toBe(true);
  });
});

describe('what is never sent', { timeout: 90_000 }, () => {
  it('a part that holds what looks like a secret: nothing goes to any model', async () => {
    const key = ['sk', 'live', 'AbCdEf0123456789AbCdEf0123456789'].join('_');
    await conflict({ main: { 1: `const token = "${key}";` } });
    const m = fake(advice({ part: 1, take: 'mine', reason: 'x' }));
    fx.repos.extras.suggest = m.fn;
    fx.repos.extras.isPrivate = async () => false;
    const { body } = await suggest();
    expect(m.asked).toHaveLength(0);
    expect(body.available).toBe(false);
    expect(body.reason).toMatch(/secret/i);
    // The answer does not repeat it.
    expect(JSON.stringify(body)).not.toContain(key);
  });

  it('a file too big to send whole is not sent in part', async () => {
    const big = 'y'.repeat(30_000);
    await conflict({ main: { 1: big } });
    const m = fake(advice({ part: 1, take: 'mine', reason: 'x' }));
    fx.repos.extras.suggest = m.fn;
    fx.repos.extras.isPrivate = async () => false;
    const { body } = await suggest();
    expect(m.asked).toHaveLength(0);
    expect(body).toMatchObject({ available: false });
    expect(body.reason).toMatch(/too large/i);
  });

  it('is the paired browser’s alone: a script with the install key cannot send file text to a model', () => {
    expect(accessFor('POST', '/repos/repo_1/conflicts/suggest')).toBe('session');
  });
});

describe('the prompt and the offline model', () => {
  const input: SuggestInput = {
    path: 'a.txt',
    mine: 'main',
    theirs: 'side',
    local: false,
    parts: [
      { index: 0, mine: ['a'], theirs: [], base: null, before: ['x'], after: ['y'] },
      { index: 1, mine: ['same'], theirs: ['same'], base: ['old'], before: [], after: [] },
      { index: 2, mine: ['m1'], theirs: ['t1', 't2'], base: null, before: [], after: [] },
    ],
  };

  it('puts each part in its own block with both sides, and tells the model the file text is data', () => {
    const text = promptParts(input);
    expect(text).toContain('### Part 1');
    expect(text).toContain('### Part 3');
    expect(text).toMatch(/Mine:/);
    expect(text).toMatch(/Theirs:/);
  });

  it('is answered by the offline model with advice read the same way as a real one', () => {
    const reply = offlineUtility('repos.resolve-conflict', promptParts(input));
    const got = readAdvice(reply, [0, 1, 2]);
    expect(got.map((g) => [g.part, g.take])).toEqual([
      [0, 'mine'],
      [1, 'mine'],
      [2, 'both'],
    ]);
    expect(got.every((g) => g.reason.length > 0)).toBe(true);
  });

  it('reads the first object in a reply wrapped in prose or a fence', () => {
    const wrapped = `Here you go:\n\`\`\`json\n${advice({ part: 1, take: 'theirs', reason: 'ok' })}\n\`\`\``;
    expect(readAdvice(wrapped, [0])).toEqual([{ part: 0, take: 'theirs', reason: 'ok' }]);
    expect(readAdvice('no json here', [0])).toEqual([]);
  });
});
