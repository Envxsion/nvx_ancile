/**
 * ------------------------------------------------------------------
 *  Title    |  Will this model fit (W4)
 *  Ref      |  roadmap W4 · src/fit.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Each verdict with its numbers, and the row's edge
 *           |  cases: shared VRAM (memory already in use, an
 *           |  integrated GPU), Apple silicon's unified memory, and
 *           |  quant choices with the most precise one that fits
 *           |  suggested.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { FIT_WORDS, fitEstimate, memoryOfHardware, OLLAMA_QUANTS, usableGb, VLLM_QUANTS } from '../src/fit';

const card = (gb: number, in_use_gb = 0) => ({
  kind: 'dedicated' as const,
  total_gb: gb,
  in_use_gb,
  label: 'RTX 4070',
});

describe('fitEstimate', () => {
  it('says Fits, Tight or Won’t fit, with the numbers', () => {
    // 8B at q4_K_M: about 6.3 GB.
    const fits = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'q4_K_M', memory: card(12) });
    expect(fits.verdict).toBe('fits');
    expect(fits.reasons[0]).toMatch(/^Fits: q4_K_M needs about [\d.]+ GB; RTX 4070 can give about 12 GB\.$/);
    const tight = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'q4_K_M', memory: card(6) });
    expect(tight.verdict).toBe('tight');
    expect(tight.reasons.join(' ')).toContain('little room');
    const no = fitEstimate({
      params_b: 8,
      quants: OLLAMA_QUANTS,
      chosen: 'fp16',
      memory: card(8),
      system_gb: 32,
    });
    expect(no.verdict).toBe('wont_fit');
    expect(no.reasons.join(' ')).toContain('spill into shared memory');
    expect(FIT_WORDS[no.verdict]).toBe("Won't fit");
  });

  it('gives an estimate per quant and suggests the most precise one that fits', () => {
    const f = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'fp16', memory: card(12) });
    expect(f.quants.map((q) => q.quant)).toEqual(['q4_K_M', 'q5_K_M', 'q8_0', 'fp16']);
    expect(f.quants.map((q) => q.verdict)).toEqual(['fits', 'fits', 'fits', 'wont_fit']);
    expect(f.suggested).toBe('q8_0');
    expect(f.reasons.join(' ')).toContain('q8_0 fits');
  });

  it('falls back to the smallest tight one, and says so when none can run', () => {
    const t = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'fp16', memory: card(6) });
    expect(t.suggested).toBe('q4_K_M');
    const none = fitEstimate({ params_b: 70, quants: OLLAMA_QUANTS, memory: card(8) });
    expect(none.suggested).toBeNull();
    expect(none.reasons.join(' ')).toContain('No precision fits');
  });

  it('shared VRAM: memory already held by loaded models is taken off', () => {
    expect(
      fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'q4_K_M', memory: card(12) }).verdict,
    ).toBe('fits');
    const busy = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'q4_K_M', memory: card(12, 6) });
    expect(busy.verdict).not.toBe('fits');
    expect(busy.reasons.join(' ')).toContain('already in use');
  });

  it('shared VRAM: an integrated GPU borrows half of system memory', () => {
    const m = memoryOfHardware({
      ram_gb: 16,
      gpu: { name: 'Intel UHD Graphics', vram_gb: null, shared: false, integrated: true },
    });
    expect(m.kind).toBe('shared');
    expect(usableGb(m)).toBe(8);
    const f = fitEstimate({ params_b: 8, quants: OLLAMA_QUANTS, chosen: 'q8_0', memory: m });
    expect(f.verdict).toBe('wont_fit');
    expect(f.suggested).toBe('q5_K_M');
  });

  it('Apple silicon: unified memory, two thirds up to 36 GB and three quarters above', () => {
    const small = memoryOfHardware({
      ram_gb: 24,
      gpu: { name: 'Apple silicon', vram_gb: null, shared: true },
    });
    expect(small.kind).toBe('unified');
    expect(usableGb(small)).toBe(16);
    expect(usableGb({ ...small, total_gb: 64 })).toBe(48);
    const f = fitEstimate({ params_b: 14, quants: OLLAMA_QUANTS, chosen: 'q8_0', memory: small });
    expect(f.verdict).toBe('wont_fit');
    expect(f.reasons[0]).toContain("Apple silicon's shared memory");
  });

  it('no graphics card: the processor runs it from memory', () => {
    const m = memoryOfHardware({ ram_gb: 32, gpu: null });
    expect(m.kind).toBe('system');
    expect(usableGb(m)).toBe(25.6);
  });

  it('a pod: several cards add up, and vLLM precisions are offered', () => {
    const one = fitEstimate({
      params_b: 70,
      quants: VLLM_QUANTS,
      chosen: 'original',
      memory: { kind: 'dedicated', total_gb: 80, label: 'A100 80GB' },
    });
    expect(one.verdict).toBe('wont_fit');
    expect(one.suggested).toBe('awq');
    expect(one.quants.find((q) => q.quant === 'fp8')?.verdict).toBe('tight');
    const two = fitEstimate({
      params_b: 70,
      quants: VLLM_QUANTS,
      chosen: 'original',
      memory: { kind: 'dedicated', total_gb: 80, count: 4, label: 'A100 80GB' },
    });
    expect(two.verdict).toBe('fits');
    expect(two.reasons[0]).toContain('A100 80GB × 4');
  });
});
