/**
 * RF1b: planned compaction. The line per model from fake prices, hysteresis, the summary appended to the
 * earlier one, old passage blocks counted as dropped at the same point, and local models only in a private notebook.
 */
import type { ModelConfig, Part } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  compactionCostUsd,
  compactionLine,
  passageTokens,
  paybackFactor,
  paybackLine,
  paysBack,
  shouldCompact,
} from '../../src/efficiency/compaction';
import { runUtility } from '../../src/threads/utility';

const flash = { input_per_mtok: 0.14, output_per_mtok: 0.28, cached_per_mtok: 0.0028 };
const plain = { input_per_mtok: 3, output_per_mtok: 15 };
const dear = { input_per_mtok: 15000, output_per_mtok: 75000, cached_per_mtok: 1500 };

describe('the line per model', () => {
  it('K is the write price over the read price, 1 without a cache price', () => {
    expect(paybackFactor(flash)).toBeCloseTo(50, 5);
    expect(paybackFactor(plain)).toBe(1);
    expect(paybackFactor({ ...flash, cache_write_per_mtok: 0.28 })).toBeCloseTo(100, 5);
  });
  it('pays once rounds x (before - after) exceeds K x after', () => {
    expect(paysBack(200_000, 10_000, 3, 50)).toBe(true);
    expect(paysBack(150_000, 10_000, 3, 50)).toBe(false);
    expect(paybackLine(10_000, 3, 50)).toBe(176_667);
  });
  it('a cheap cached model on a 1M window lands near 150k to 250k, never filling the window', () => {
    const l = compactionLine({ prices: flash, window: 1_000_000, kept: 8_500 });
    expect(l.tokens).toBeGreaterThan(150_000);
    expect(l.tokens).toBeLessThan(250_000);
    expect(l.tokens as number).toBeLessThan(600_000);
  });
  it('differs per model: no cache price compacts earlier, a small window leaves it to the critical line', () => {
    const a = compactionLine({ prices: plain, window: 200_000, kept: 8_500 });
    const b = compactionLine({ prices: flash, window: 1_000_000, kept: 8_500 });
    expect(a.tokens as number).toBeLessThan(b.tokens as number);
    const small = compactionLine({ prices: flash, window: 128_000, kept: 8_500 });
    expect(small).toMatchObject({ tokens: null, why: 'beyond_window' });
  });
  it('is never planned when the compaction itself would cost over the cap', () => {
    expect(compactionLine({ prices: dear, window: 1_000_000, kept: 8_500 })).toMatchObject({
      tokens: null,
      why: 'over_cap',
    });
    expect(compactionCostUsd(flash, 200_000, 1_500)).toBeLessThan(0.5);
  });
  it('has no line without a window', () => {
    expect(compactionLine({ prices: flash, window: 0, kept: 1 }).why).toBe('no_window');
  });
});

describe('hysteresis', () => {
  const line = { tokens: 100_000, why: null, k: 50 } as const;
  it('waits for the line', () => {
    expect(shouldCompact(99_000, line, { turns: null, tokens: 0 })).toBe(false);
    expect(shouldCompact(100_000, line, { turns: null, tokens: 0 })).toBe(true);
  });
  it('after a compaction it waits for turns and regrowth, so it does not flap', () => {
    expect(shouldCompact(120_000, line, { turns: 2, tokens: 60_000 })).toBe(false);
    expect(shouldCompact(120_000, line, { turns: 8, tokens: 5_000 })).toBe(false);
    expect(shouldCompact(120_000, line, { turns: 8, tokens: 30_000 })).toBe(true);
  });
  it('never fires without a line', () => {
    expect(shouldCompact(9e9, { tokens: null, why: 'over_cap', k: 1 }, { turns: null, tokens: 0 })).toBe(
      false,
    );
  });
});

describe('old passage blocks', () => {
  const parts = (tool: string, result: string): Part[] => [
    { type: 'tool_call', call_id: tool, tool, args: {} },
    { type: 'tool_result', call_id: tool, ok: true, result },
  ];
  it('counts source results across messages, not other tools', () => {
    const big = 'passage text '.repeat(200);
    const n = passageTokens([
      { parts: [parts('search_sources', big)[0] as Part] },
      { parts: [parts('search_sources', big)[1] as Part] },
      { parts: parts('fs_read', big) },
    ]);
    expect(n).toBeGreaterThan(500);
    expect(passageTokens([{ parts: parts('fs_read', big) }])).toBe(0);
  });
});

describe('private notebooks', () => {
  it('ask the registry for local models only', async () => {
    const seen: unknown[] = [];
    const registry = {
      chain: (_c: string, _e: unknown, opts: unknown) => {
        seen.push(opts);
        return [];
      },
    };
    const deps = { registry, gateway: {}, promptsDir: '.' } as unknown as Parameters<typeof runUtility>[0];
    // Private and no model on this computer: refused (nothing to fall back to), not a quiet null.
    await expect(
      runUtility(deps, {
        promptId: 'threads.compact',
        fallback: 'x {{turns}}',
        vars: {},
        scope: { private: true },
      }),
    ).rejects.toMatchObject({ code: 'privacy.helper_needs_local' });
    await runUtility(deps, {
      promptId: 'threads.compact',
      fallback: 'x',
      vars: {},
      scope: { private: false },
    });
    expect(seen).toEqual([{ local: true }, {}]);
  });
});

void ({} as ModelConfig);
