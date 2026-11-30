import { MemoryType } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { applyPolicy, type CaptureCandidate } from '../../src/memory/capture';
import { cosine, Neighbours } from '../../src/memory/neighbours';
import { adjustConfidence, checkScope, parseScopePath, scopePath } from '../../src/memory/scopes';
import { DEFAULT_MEMORY_CONFIG } from '../../src/memory/service';

describe('thread and task scope paths (M5)', () => {
  it('maps ids to ordinary memory files and back', () => {
    expect(scopePath('thread', 'thr_abc-1')).toBe('THREADS/thr_abc-1.md');
    expect(scopePath('task', 'task_9')).toBe('TASKS/task_9.md');
    expect(parseScopePath('THREADS/thr_abc-1.md')).toEqual({ scope: 'thread', id: 'thr_abc-1' });
    expect(parseScopePath('USER.md')).toBeNull();
  });
  it('refuses an id that could climb out of the folder', () => {
    expect(scopePath('thread', '../USER')).toBeNull();
    expect(scopePath('task', 'a/b')).toBeNull();
    expect(parseScopePath('THREADS/../USER.md')).toBeNull();
  });
  it('ships both scopes in the default config, and the contract accepts them', () => {
    expect(DEFAULT_MEMORY_CONFIG.types.threads?.scope).toBe('thread');
    expect(DEFAULT_MEMORY_CONFIG.types.tasks?.scope).toBe('task');
    expect(MemoryType.safeParse(DEFAULT_MEMORY_CONFIG.types.threads).success).toBe(true);
    expect(MemoryType.safeParse(DEFAULT_MEMORY_CONFIG.types.tasks).success).toBe(true);
  });
});

describe('scope sanity check (M5)', () => {
  it('lowers a "you" rule that names notebook things', () => {
    const c = checkScope('Always run the tests in src/memory/service.ts before editing the repo', 'user');
    expect(c.factor).toBeLessThan(1);
    expect(c.note).toMatch(/one notebook/);
  });
  it('lowers a notebook rule that reads as a rule about the person', () => {
    expect(checkScope('I always prefer British spelling', 'notebook').factor).toBeLessThan(1);
  });
  it('leaves a fitting scope alone, and statements too short to judge', () => {
    expect(checkScope('I prefer tables when comparing options', 'user').factor).toBe(1);
    expect(checkScope('Cite APA in this notebook, see refs/style.md', 'notebook').factor).toBe(1);
    expect(checkScope('Metric units', 'user').factor).toBe(1);
  });
  it('only ever lowers a confidence', () => {
    expect(adjustConfidence(0.9, { factor: 0.7, note: '' })).toBe(0.63);
    expect(adjustConfidence(0.9, { factor: 1, note: '' })).toBe(0.9);
  });
  it('a lowered guess falls under the threshold and is proposed, not saved', () => {
    const cand: CaptureCandidate = {
      kind: 'preference',
      targetPath: 'USER.md',
      section: 'Preferences',
      text: 'Run the tests in src/a.ts',
      confidence: adjustConfidence(0.9, { factor: 0.7, note: '' }),
      evidence: [],
      provenance: 'user_message',
    };
    const d = { op: 'add' as const, text: cand.text, rationale: '' };
    expect(applyPolicy(cand, d, 0.85, 'auto_confident')).toBe('propose');
    expect(applyPolicy({ ...cand, confidence: 0.9 }, d, 0.85, 'auto_confident')).toBe('auto_apply');
  });
});

describe('neighbours by meaning (M7)', () => {
  const pool = ['Prefers dark mode in every editor', 'Deploys go out on Thursdays', 'Ok'];
  // A fake embedder: sentences about "night theme" and "dark mode" share a vector.
  const fake = vi.fn(async (texts: string[]) => ({
    model: 'm1',
    vectors: texts.map((t) =>
      /dark|night/i.test(t) ? [1, 0] : /deploy|ship/i.test(t) ? [0, 1] : [0.5, 0.5],
    ),
  }));

  it('finds the same meaning in different words', async () => {
    const n = new Neighbours(fake);
    const out = await n.nearest('Likes a night theme everywhere', pool, (t) => t, { min: 0.5 });
    expect(out[0]?.item).toBe(pool[0]);
    expect(out[0]?.by).toBe('meaning');
  });
  it('embeds an unchanged entry once', async () => {
    fake.mockClear();
    const n = new Neighbours(fake);
    await n.nearest('Likes a night theme everywhere', pool, (t) => t);
    await n.nearest('Prefers the night theme in editors', pool, (t) => t);
    const embeddedEntries = fake.mock.calls.flatMap((c) => c[0]).filter((t) => pool.includes(t));
    expect(embeddedEntries.filter((t) => t === pool[0])).toHaveLength(1);
  });
  it('falls back to words when the model is offline, and does not retry at once', async () => {
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    let clock = 0;
    const n = new Neighbours(down, () => clock, 1000);
    const out = await n.nearest('Deploys go out on Thursdays', pool, (t) => t, { min: 0.3 });
    expect(out[0]?.item).toBe(pool[1]);
    expect(out[0]?.by).toBe('words');
    await n.nearest('Deploys go out on Thursdays', pool, (t) => t);
    expect(down).toHaveBeenCalledTimes(1);
    clock = 2000;
    await n.nearest('Deploys go out on Thursdays', pool, (t) => t);
    expect(down).toHaveBeenCalledTimes(2);
  });
  it('works with no embedder at all', async () => {
    const out = await new Neighbours(null).nearest('Deploys go out on Thursdays', pool, (t) => t, {
      min: 0.3,
    });
    expect(out[0]?.by).toBe('words');
  });
  it('scores very short entries by words only', async () => {
    fake.mockClear();
    const out = await new Neighbours(fake).nearest('Okay then, that sounds fine to me', pool, (t) => t);
    expect(fake.mock.calls.flatMap((c) => c[0])).not.toContain('Ok');
    expect(out.find((o) => o.item === 'Ok')?.by ?? 'words').toBe('words');
  });
  it('treats a wrong-sized answer like an outage', async () => {
    const n = new Neighbours(async () => ({ model: 'm1', vectors: [[1]] }));
    const out = await n.nearest('Prefers dark mode in every editor', pool, (t) => t, { min: 0.3 });
    expect(out[0]?.by).toBe('words');
  });
  it('cosine handles empty and mismatched vectors', () => {
    expect(cosine([], [])).toBe(0);
    expect(cosine([1, 0], [1])).toBe(0);
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
  });
});
