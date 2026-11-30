/**
 * ------------------------------------------------------------------
 *  Title    |  GPU classes and listed prices
 *  Ref      |  DESIGN.md §4.3 · CT1 (agents and GPU nodes)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two questions the fixed compute checks need before a
 *           |  node exists: "does a node I already have fit this
 *           |  request" (same class or better) and "about what will
 *           |  it cost an hour". Also the next fit to offer when the
 *           |  provider is out of a GPU.
 *  How      |  A small table of common cloud GPUs: memory, a speed
 *           |  step (a higher step is a faster card), a listed price
 *           |  for a rented card. Names are matched loosely, because
 *           |  a provider spells one card several ways.
 *  Note     |  Prices are about, from the providers' public lists, and
 *           |  only used to estimate and to cap. The real rate arrives
 *           |  with the node and is what the Controller bills. An
 *           |  unknown card is priced high on purpose, so it asks.
 * ------------------------------------------------------------------
 */

export interface GpuClass {
  /** The provider's id for it (what a create request carries). */
  id: string;
  /** Short name for people. */
  label: string;
  vram_gb: number;
  /** A faster card has a higher step. */
  step: number;
  /** About, dollars an hour for one card. */
  usd_hr: number;
  match: RegExp;
}

export const GPU_CLASSES: readonly GpuClass[] = [
  { id: 'NVIDIA RTX A4000', label: 'RTX A4000', vram_gb: 16, step: 2, usd_hr: 0.25, match: /a4000/ },
  { id: 'NVIDIA GeForce RTX 3090', label: 'RTX 3090', vram_gb: 24, step: 3, usd_hr: 0.46, match: /3090/ },
  { id: 'NVIDIA RTX A5000', label: 'RTX A5000', vram_gb: 24, step: 3, usd_hr: 0.27, match: /a5000/ },
  { id: 'NVIDIA L4', label: 'L4', vram_gb: 24, step: 3, usd_hr: 0.43, match: /\bl4\b/ },
  { id: 'NVIDIA GeForce RTX 4090', label: 'RTX 4090', vram_gb: 24, step: 4, usd_hr: 0.69, match: /4090/ },
  { id: 'NVIDIA RTX A6000', label: 'RTX A6000', vram_gb: 48, step: 4, usd_hr: 0.79, match: /a6000/ },
  { id: 'NVIDIA A40', label: 'A40', vram_gb: 48, step: 4, usd_hr: 0.4, match: /\ba40\b/ },
  { id: 'NVIDIA L40S', label: 'L40S', vram_gb: 48, step: 5, usd_hr: 0.86, match: /l40s?\b/ },
  {
    id: 'NVIDIA RTX 6000 Ada Generation',
    label: 'RTX 6000 Ada',
    vram_gb: 48,
    step: 5,
    usd_hr: 0.77,
    match: /6000 ada/,
  },
  { id: 'NVIDIA A100 80GB PCIe', label: 'A100 80GB', vram_gb: 80, step: 6, usd_hr: 1.64, match: /a100/ },
  { id: 'NVIDIA H100 80GB HBM3', label: 'H100 80GB', vram_gb: 80, step: 7, usd_hr: 2.69, match: /h100/ },
  { id: 'NVIDIA H200', label: 'H200', vram_gb: 141, step: 8, usd_hr: 3.59, match: /h200/ },
  { id: 'NVIDIA B200', label: 'B200', vram_gb: 180, step: 9, usd_hr: 5.98, match: /b200/ },
];

/** Counted for a card that is not in the table: high, so a create of one asks. */
export const UNKNOWN_GPU_USD_HR = 6;

const tidy = (name: string) =>
  name
    .toLowerCase()
    .replace(/\d+\s*[x×]\s*/, ' ')
    .replace(/nvidia|geforce|tesla|quadro/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The table row a provider's GPU name matches, or null. */
export function gpuClass(name: string | null | undefined): GpuClass | null {
  if (!name) return null;
  const t = tidy(name);
  return GPU_CLASSES.find((g) => g.match.test(t)) ?? null;
}

/** How many cards a name says it has ("2× RTX A6000"); one when it does not say. */
export function gpuCount(name: string | null | undefined): number {
  const m = /(\d+)\s*[x×]/i.exec(name ?? '');
  const n = m ? Number(m[1]) : 1;
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : 1;
}

/** About, dollars an hour for these cards. */
export function listedRate(gpuTypeId: string, count: number): { usd_hr: number; known: boolean } {
  const g = gpuClass(gpuTypeId);
  return { usd_hr: (g?.usd_hr ?? UNKNOWN_GPU_USD_HR) * count, known: g !== null };
}

/**
 * Does a card you have do the job of the one asked for: the same class or a faster one, with at least
 * as much memory and as many cards. Two cards that are not in the table fit only when they are named alike.
 */
export function gpuFits(
  have: { name: string; count: number },
  want: { name: string; count: number },
): boolean {
  if (have.count < want.count) return false;
  const h = gpuClass(have.name);
  const w = gpuClass(want.name);
  if (!h || !w) return tidy(have.name) === tidy(want.name);
  return h.vram_gb >= w.vram_gb && h.step >= w.step;
}

/** The cards to try when the provider has none of this one: as good or better, cheapest first. */
export function nextFits(wantName: string, tried: readonly string[] = []): GpuClass[] {
  const w = gpuClass(wantName);
  if (!w) return [];
  const skip = new Set(tried.map((t) => gpuClass(t)?.id ?? t));
  return GPU_CLASSES.filter(
    (g) => g.id !== w.id && !skip.has(g.id) && g.vram_gb >= w.vram_gb && g.step >= w.step,
  )
    .sort((a, b) => a.usd_hr - b.usd_hr)
    .slice(0, 3);
}
