/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: Signals
 *  Ref      |  D13 · ui/icons/index.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The glyphs for what is true or needs you.
 *  How      |  Drawn on the 16 grid with one pen (round caps, round
 *           |  joins, no fill). `d` is the pen; `a` and `g` are the
 *           |  accent and the glint, drawn in the same ink and in
 *           |  gold and saffron on Pro (types.ts). `d12` is the cut
 *           |  for 12 px where the full drawing would clog.
 * ------------------------------------------------------------------
 */

import type { Glyph } from './types';

export const SIGNALS_GLYPHS = {
  warn: { d: 'M8 2.5l6 10.5H2L8 2.5ZM8 6.5v3M8 11.25h.01' },
  alert: { d: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8 5v3.5M8 10.75h.01' },
  question: { d: 'M6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4M8 11.3h.01' },
  info: { d: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8 7.25v3.75M8 5.25h.01' },
  bell: { d: 'M4 11V7a4 4 0 0 1 8 0v4l1 1.5H3L4 11ZM6.5 14h3' },
  shield: { d: 'M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4l5-2Z' },
  why: {
    d: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4M8 11.3h.01',
    d12: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
  },
  evidence: { d: 'M3 13V5l5-2.5L13 5v8M6 13V8h4v5', d12: 'M3 13V5l5-2.5L13 5v8' },
  factcheck: { d: 'M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4l5-2Z', a: 'M5.75 8l1.6 1.6 3-3.2' },
  seal: {
    d: 'M8 2l1.4 1.2 1.8-.3.6 1.7 1.7.6-.3 1.8L14 8l-1.2 1.4.3 1.8-1.7.6-.6 1.7-1.8-.3L8 14l-1.4-1.2-1.8.3-.6-1.7-1.7-.6.3-1.8L2 8l1.2-1.4-.3-1.8 1.7-.6.6-1.7 1.8.3L8 2Z',
    a: 'M5.8 8.2l1.5 1.5 3-3',
    d12: 'M8 2l1.4 1.2 1.8-.3.6 1.7 1.7.6-.3 1.8L14 8l-1.2 1.4.3 1.8-1.7.6-.6 1.7-1.8-.3L8 14l-1.4-1.2-1.8.3-.6-1.7-1.7-.6.3-1.8L2 8l1.2-1.4-.3-1.8 1.7-.6.6-1.7 1.8.3L8 2Z',
  },
  eye: {
    d: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  },
  star: { d: 'M8 2.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8L8 11.1l-3.4 1.8.7-3.8-2.8-2.6 3.8-.5L8 2.5Z' },
  zap: { d: 'M9 2L3.5 9H8l-1 5 5.5-7H8l1-5Z' },
  clock: { d: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z', a: 'M8 5v3.2l2 1.3' },
  pulse: { d: 'M1.5 8h3l1.5-4 3 8 1.5-4h4' },
  dot: { d: 'M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z' },
  terminal: { d: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5' },
  sparkle: {
    d: 'M8 2.5l1.2 3.3 3.3 1.2-3.3 1.2L8 11.5 6.8 8.2 3.5 7l3.3-1.2L8 2.5Z',
    a: 'M12.5 11v2.5M11.25 12.25h2.5',
  },
  compare: { d: 'M3 3h4v10H3zM9 3h4v10H9z' },
} as const satisfies Record<string, Glyph>;
