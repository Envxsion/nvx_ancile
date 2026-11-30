/**
 * ------------------------------------------------------------------
 *  Title    |  The fit line (tests)
 *  Ref      |  roadmap W4 · src/models/FitLine.tsx, QuantPicker.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each case in W4 has a test that fails when it breaks:
 *           |  a card too small, shared memory on an integrated card,
 *           |  Apple silicon's unified memory, and a smaller precision
 *           |  that saves a model.
 *  How      |  Pure sums and a render of the line; no Core.
 * ------------------------------------------------------------------
 */
import type { LocalHardware } from '@nvx/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FitLine, hardwareMemory } from '../src/models/FitLine';
import { quantFit } from '../src/models/QuantPicker';

const model = {
  params_b: 8,
  context_window: 32_768,
  quant_tags: { q4_K_M: 'm:8b-q4_K_M', q8_0: 'm:8b-q8_0', fp16: 'm:8b-fp16' },
};

const hw = (gpu: LocalHardware['gpu'], ram = 16): LocalHardware => ({
  os: 'windows',
  ram_gb: ram,
  gpu,
  disk_free_gb: 200,
  disk_where: 'C:',
});

describe('W4: the fit estimate', () => {
  it('treats a card with its own memory as the limit, and says Won’t fit when the model is bigger', () => {
    const small = quantFit(
      { ...model, params_b: 32 },
      hw({ name: 'RTX 4060', vram_gb: 8, shared: false }),
      'q8_0',
    );
    expect(small?.verdict).toBe('wont_fit');
    expect(small?.suggested === null || small?.suggested === 'q4_K_M').toBe(true);
    const roomy = quantFit(model, hw({ name: 'RTX 4090', vram_gb: 24, shared: false }), 'q4_K_M');
    expect(roomy?.verdict).toBe('fits');
  });

  it('counts only part of the computer’s memory on Apple silicon and on an integrated card', () => {
    const apple = hardwareMemory(hw({ name: 'Apple silicon', vram_gb: null, shared: true }, 16));
    expect(apple.kind).toBe('unified');
    const integrated = hardwareMemory(hw({ name: 'Intel UHD', vram_gb: null, shared: false }, 16));
    expect(integrated.kind).toBe('shared');
    const none = hardwareMemory(hw(null, 16));
    expect(none.kind).toBe('system');
    // 16 GB of unified memory cannot hold fp16 8B (about 18 GB), but holds the 4-bit one.
    const est = quantFit(model, hw({ name: 'Apple silicon', vram_gb: null, shared: true }, 16), 'fp16');
    expect(est?.verdict).toBe('wont_fit');
    expect(est?.quants.find((q) => q.quant === 'q4_K_M')?.verdict).not.toBe('wont_fit');
    expect(est?.suggested).not.toBe('fp16');
  });

  it('suggests the most precise precision that fits, and shows the numbers behind the verdict', () => {
    const est = quantFit(model, hw({ name: 'RTX 4070', vram_gb: 12, shared: false }), 'fp16');
    expect(est?.verdict).toBe('wont_fit');
    expect(est?.suggested).toBe('q8_0');
    render(est ? <FitLine estimate={est} /> : null);
    expect(screen.getAllByText("Won't fit").length).toBeGreaterThan(0);
    expect(screen.getByText('Suggested')).toBeTruthy();
  });

  it('draws nothing when the weights’ count or the hardware is not known', () => {
    expect(quantFit({ ...model, params_b: undefined as unknown as number }, hw(null), null)).toBeNull();
    expect(quantFit(model, undefined, null)).toBeNull();
  });
});
