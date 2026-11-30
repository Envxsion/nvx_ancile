/**
 * ------------------------------------------------------------------
 *  Title    |  Where the card goes
 *  Ref      |  H4 (spec W1-H4) section 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put a tour card inside the window, never over any
 *           |  place it lights and never over the approval gate
 *           |  (layer 5), and put it somewhere new when the window
 *           |  changes size.
 *  How      |  Pure geometry. It tries the side the step asked for,
 *           |  then the other sides, then the corners; if every place
 *           |  covers something it takes the one that covers least.
 * ------------------------------------------------------------------
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Spot = { left: number; top: number };

const overlap = (a: Box, b: Box): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};

export function placeCard(o: {
  /** The places lit, the first being the one the card points at. */
  targets: readonly Box[];
  side?: 'top' | 'bottom' | 'left' | 'right' | undefined;
  w: number;
  h: number;
  vw: number;
  vh: number;
  /** Things the card must not cover (the gate). */
  avoid?: readonly Box[];
  pad?: number;
  gap?: number;
}): Spot {
  const { targets, w, h, vw, vh } = o;
  const pad = o.pad ?? 6;
  const gap = o.gap ?? 14;
  const edge = 8;
  const keepClear: Box[] = [
    ...targets.map((t) => ({ x: t.x - pad, y: t.y - pad, w: t.w + pad * 2, h: t.h + pad * 2 })),
    ...(o.avoid ?? []),
  ];
  const clamp = (s: Spot): Spot => ({
    left: Math.min(Math.max(edge, s.left), Math.max(edge, vw - w - edge)),
    top: Math.min(Math.max(edge, s.top), Math.max(edge, vh - h - edge)),
  });
  const fits = (s: Spot) =>
    s.left >= edge && s.top >= edge && s.left + w <= vw - edge && s.top + h <= vh - edge;
  const covered = (s: Spot) =>
    keepClear.reduce((sum, b) => sum + overlap({ x: s.left, y: s.top, w, h }, b), 0);

  const first = targets[0];
  const sides: Spot[] = [];
  if (first) {
    const at = (p: string): Spot =>
      p === 'bottom'
        ? { left: first.x + first.w / 2 - w / 2, top: first.y + first.h + pad + gap }
        : p === 'top'
          ? { left: first.x + first.w / 2 - w / 2, top: first.y - pad - gap - h }
          : p === 'right'
            ? { left: first.x + first.w + pad + gap, top: first.y + first.h / 2 - h / 2 }
            : { left: first.x - pad - gap - w, top: first.y + first.h / 2 - h / 2 };
    for (const p of [o.side ?? 'bottom', 'bottom', 'top', 'right', 'left']) sides.push(at(p));
  } else {
    const mid = clamp({ left: (vw - w) / 2, top: (vh - h) / 2 });
    if (covered(mid) === 0) return mid;
  }
  const corners = [
    { left: vw - w - edge, top: vh - h - edge },
    { left: edge, top: vh - h - edge },
    { left: vw - w - edge, top: edge },
    { left: edge, top: edge },
  ].map(clamp);

  for (const s of sides) if (fits(s) && covered(s) === 0) return s;
  for (const s of corners) if (covered(s) === 0) return s;
  const all = [...sides.map(clamp), ...corners];
  return all.reduce((best, s) => (covered(s) < covered(best) ? s : best), all[0] as Spot);
}
