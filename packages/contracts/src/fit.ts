/**
 * ------------------------------------------------------------------
 *  Title    |  Will this model fit: a hardware estimate per precision
 *  Ref      |  roadmap W4 · docs/models.md (Will it fit) · openrouter.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Before a local model is pulled or a pod is rented, say
 *           |  "Fits", "Tight" or "Won't fit", with the numbers behind
 *           |  it, for each precision the model comes in, and suggest
 *           |  the most precise one that fits.
 *  How      |  Pure. Need: memoryEstimateGb (weights, a working cache
 *           |  for the window, 10% for the runtime). Have: what the
 *           |  memory can give a model, by kind:
 *           |    dedicated  a graphics card's own memory (× cards)
 *           |    unified    Apple silicon: the GPU may use about two
 *           |               thirds of memory up to 36 GB, three
 *           |               quarters above (macOS's default limit)
 *           |    shared     an integrated GPU on Windows or Linux: it
 *           |               borrows up to half of system memory
 *           |    system     no graphics card found: the processor
 *           |               runs it from memory, keeping 20% for the
 *           |               rest of the computer
 *           |  minus what is already in use (models loaded now).
 *           |  vramFit decides: fits within 90%, tight up to 100%.
 *  Note     |  An estimate, said as one. A dedicated card that is too
 *           |  small says the model would spill into shared memory and
 *           |  run slowly, rather than pretending it fits.
 * ------------------------------------------------------------------
 */

import { memoryEstimateGb, OLLAMA_QUANT_BITS, VLLM_QUANT_BITS, vramFit } from './openrouter';

export type FitMemoryKind = 'dedicated' | 'unified' | 'shared' | 'system';
export type FitVerdict = 'fits' | 'tight' | 'wont_fit';

export const FIT_WORDS: Record<FitVerdict, string> = { fits: 'Fits', tight: 'Tight', wont_fit: "Won't fit" };

export interface FitMemory {
  kind: FitMemoryKind;
  /** The card's memory (dedicated), or all of the computer's memory (unified, shared, system). */
  total_gb: number;
  /** Cards of this size (a pod may have several); 1 when absent. */
  count?: number;
  /** Already held by other models or apps. */
  in_use_gb?: number;
  /** "RTX 4070", "Apple silicon", "Intel UHD Graphics". */
  label: string;
}

export interface QuantChoice {
  /** "q4_K_M", "awq", "original". */
  id: string;
  bits: number;
}

export interface QuantFit {
  quant: string;
  need_gb: number;
  verdict: FitVerdict;
}

export interface FitEstimate {
  /** The verdict for the chosen precision (or the first offered). */
  verdict: FitVerdict;
  quant: string;
  need_gb: number;
  have_gb: number;
  quants: QuantFit[];
  /** The most precise one that fits; else the smallest that is tight; null when none can run. */
  suggested: string | null;
  /** Plain sentences with the numbers. The first one is the line. */
  reasons: string[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const gb = (n: number) => `${round1(n)} GB`;

/** What the memory can give one model, after what is in use. */
export function usableGb(m: FitMemory): number {
  const total = m.total_gb * Math.max(1, m.count ?? 1);
  const share =
    m.kind === 'dedicated'
      ? 1
      : m.kind === 'unified'
        ? m.total_gb <= 36
          ? 2 / 3
          : 3 / 4
        : m.kind === 'shared'
          ? 0.5
          : 0.8;
  return Math.max(0, round1(total * share - Math.max(0, m.in_use_gb ?? 0)));
}

export const OLLAMA_QUANTS: QuantChoice[] = Object.entries(OLLAMA_QUANT_BITS).map(([id, bits]) => ({
  id,
  bits,
}));
export const VLLM_QUANTS: QuantChoice[] = Object.entries(VLLM_QUANT_BITS).map(([id, bits]) => ({ id, bits }));

export function fitEstimate(input: {
  params_b: number;
  /** The window to plan for, in tokens (8,192 when absent). */
  context?: number;
  quants: readonly QuantChoice[];
  chosen?: string | null;
  memory: FitMemory;
  /** For the spill note: the computer's memory beside a dedicated card. */
  system_gb?: number | null;
}): FitEstimate {
  const have = usableGb(input.memory);
  const ctx = input.context ?? 8_192;
  const quants: QuantFit[] = input.quants.map((q) => {
    const need = memoryEstimateGb(input.params_b, q.bits, ctx);
    return { quant: q.id, need_gb: need, verdict: toVerdict(vramFit(need, have)) };
  });
  const bitsOf = new Map(input.quants.map((q) => [q.id, q.bits]));
  const byPrecision = [...quants].sort((a, b) => (bitsOf.get(b.quant) ?? 0) - (bitsOf.get(a.quant) ?? 0));
  const suggested =
    byPrecision.find((q) => q.verdict === 'fits')?.quant ??
    [...byPrecision].reverse().find((q) => q.verdict === 'tight')?.quant ??
    null;
  const pick = quants.find((q) => q.quant === input.chosen) ?? quants[0];
  if (!pick)
    return {
      verdict: 'wont_fit',
      quant: '',
      need_gb: 0,
      have_gb: have,
      quants,
      suggested: null,
      reasons: [],
    };

  const m = input.memory;
  const where =
    m.kind === 'dedicated'
      ? `${m.label}${(m.count ?? 1) > 1 ? ` × ${m.count}` : ''}`
      : m.kind === 'unified'
        ? `${m.label}'s shared memory`
        : m.kind === 'shared'
          ? `${m.label}, which borrows system memory`
          : 'memory (no graphics card found, so the processor runs it)';
  const reasons: string[] = [
    `${FIT_WORDS[pick.verdict]}: ${pick.quant} needs about ${gb(pick.need_gb)}; ${where} can give about ${gb(have)}.`,
  ];
  if ((m.in_use_gb ?? 0) > 0)
    reasons.push(`${gb(m.in_use_gb ?? 0)} of it is already in use by models loaded now.`);
  if (m.kind === 'unified' || m.kind === 'shared')
    reasons.push(
      `Of ${gb(m.total_gb)} in all, the graphics part may use only some; the rest is kept for the computer.`,
    );
  if (pick.verdict === 'tight')
    reasons.push('It should load, with little room left for a longer window or other apps.');
  if (pick.verdict === 'wont_fit' && m.kind === 'dedicated' && (input.system_gb ?? 0) > 0)
    reasons.push('Past the card it would spill into shared memory and run slowly.');
  if (suggested && suggested !== pick.quant && pick.verdict !== 'fits') {
    const s = quants.find((q) => q.quant === suggested);
    if (s)
      reasons.push(
        `${s.quant} ${s.verdict === 'fits' ? 'fits' : 'is tight but loads'} (about ${gb(s.need_gb)}).`,
      );
  }
  if (!suggested) reasons.push('No precision fits here. Pick a smaller model, or run it on a rented GPU.');
  return {
    verdict: pick.verdict,
    quant: pick.quant,
    need_gb: pick.need_gb,
    have_gb: have,
    quants,
    suggested,
    reasons,
  };
}

const toVerdict = (v: 'fits' | 'tight' | 'no'): FitVerdict => (v === 'no' ? 'wont_fit' : v);

/**
 * The memory a local model would get on this computer, from Core's LocalHardware: a graphics card,
 * Apple silicon's unified memory, an integrated GPU's borrowed memory, or the processor's.
 */
export function memoryOfHardware(
  hw: {
    ram_gb: number;
    gpu: { name: string; vram_gb: number | null; shared: boolean; integrated?: boolean } | null;
  },
  inUseGb = 0,
): FitMemory {
  if (hw.gpu?.shared) return { kind: 'unified', total_gb: hw.ram_gb, in_use_gb: inUseGb, label: hw.gpu.name };
  if (hw.gpu?.integrated)
    return { kind: 'shared', total_gb: hw.ram_gb, in_use_gb: inUseGb, label: hw.gpu.name };
  if (hw.gpu?.vram_gb)
    return { kind: 'dedicated', total_gb: hw.gpu.vram_gb, in_use_gb: inUseGb, label: hw.gpu.name };
  return { kind: 'system', total_gb: hw.ram_gb, in_use_gb: inUseGb, label: 'This computer' };
}
