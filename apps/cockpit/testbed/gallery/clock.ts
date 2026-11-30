/**
 * ------------------------------------------------------------------
 *  Title    |  Fixed clock and seeded random
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Two runs of the same story draw the same pixels. "2 min
 *           |  ago" is always 2 min ago, and nothing random moves.
 *  How      |  Date starts at NOW and runs forward from there at real
 *           |  speed (timers and animations still work). Math.random
 *           |  is a small seeded generator, reseeded for every show.
 * ------------------------------------------------------------------
 */

/** 22 Oct 2026, 02:00 UTC. */
export const NOW = Date.UTC(2026, 9, 22, 2, 0, 0);

let installed = false;

export function installClock(): void {
  if (installed) return;
  installed = true;
  const RealDate = Date;
  const t0 = RealDate.now();
  const now = () => NOW + (RealDate.now() - t0);
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(now());
      else super(...(args as [number]));
    }
    static override now() {
      return now();
    }
  }
  globalThis.Date = FixedDate as DateConstructor;
}

let seed = 1;
export function reseed(text: string): void {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  seed = h >>> 0 || 1;
}

export function installRandom(): void {
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An ISO time `ms` before the fixed now. */
export const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
