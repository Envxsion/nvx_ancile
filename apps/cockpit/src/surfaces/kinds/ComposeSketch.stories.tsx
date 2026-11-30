/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the sketch block, as good as hand-written web code
 *  Ref      |  roadmap DI1, GU1 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Drawings people asked a model for in real
 *           |  threads, drawn the way the sketch block now lets a model
 *           |  write them: a Raspberry Pi with its 40-pin header (two
 *           |  repeats, never a coordinate by hand), a city map on graph
 *           |  paper with callouts, a part on a ruler and one on dots;
 *           |  and the states a drawing can be in.
 *  How      |  The real SurfaceHost on a stored compose surface. Each
 *           |  spec goes through the normaliser and the checker first,
 *           |  as a model's call does. Night and Day come from the
 *           |  gallery, which draws every state at four widths and in
 *           |  both worlds and runs the layout rules on each.
 * ------------------------------------------------------------------
 */

import { checkSurface, normaliseSurfaceCall, type Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import { ThreadIdContext } from '../../lib/threadContext';
import { SurfaceHost } from '../SurfaceHost';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 60) => (hard ? cut(awkward, max) : plain);

/** A spec as the checker keeps it, the way a model's call becomes one. */
function kept(raw: Record<string, unknown>): Record<string, unknown> {
  const c = checkSurface(normaliseSurfaceCall({ kind: 'compose', spec: raw }).call, {});
  return c.ok ? (c.call.spec as unknown as Record<string, unknown>) : raw;
}

const idOf = (spec: unknown): string => {
  let h = 5381;
  for (const ch of JSON.stringify(spec)) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return `sf_${h.toString(16).padStart(8, '0')}abcdef01`;
};

const stored = (spec: Record<string, unknown>): Surface => ({
  id: idOf(spec),
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'compose',
  spec,
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-25T01:00:00.000Z',
  answered_at: null,
});

const show = (spec: Record<string, unknown>) => (
  <ThreadIdContext.Provider value="thr_story">
    <div style={{ padding: 8, minWidth: 0 }}>
      <SurfaceHost surface={stored(kept(spec))} />
    </div>
  </ThreadIdContext.Provider>
);

/* ------------------------------------------------------------------ a Raspberry Pi with its header */

/** Which pins are not plain GPIO: number, tone (3V3 and 5V power, ground). */
const SPECIAL: [number, 'warn' | 'danger' | 'muted'][] = [
  [1, 'warn'],
  [17, 'warn'],
  [2, 'danger'],
  [4, 'danger'],
  ...[6, 9, 14, 20, 25, 30, 34, 39].map((n) => [n, 'muted'] as [number, 'muted']),
];

/**
 * A Raspberry Pi 4 as a model writes it now: the board and its parts as boxes in millimetres, the 40-pin header as two
 * repeats (odd pins along the back, even in front), a taller pin for each power and ground one, and a tag on every
 * part worth naming. No coordinate is projected by hand.
 */
const pi = (hard: boolean, title: string) => {
  const pitch = 2.54;
  const x0 = 7;
  const pin = (n: number) => ({
    type: 'box',
    x: x0 + Math.floor((n - 1) / 2) * pitch,
    y: n % 2 ? 51.2 : 48.7,
    z: 1.6,
    w: 1.4,
    d: 1.4,
    h: 6,
  });
  return {
    title: word(hard, 'Raspberry Pi 4 and its 40-pin header', title),
    blocks: [
      {
        type: 'sketch',
        title: 'Isometric view, in millimetres (not to scale)',
        w: 700,
        h: 380,
        shapes: [
          {
            type: 'box',
            x: 0,
            y: 0,
            w: 85,
            d: 56,
            h: 1.6,
            tone: 'success',
            fill: 'solid',
            depth: 1,
            tag: 'Board',
            label: 'The board, 85 by 56 mm',
          },
          // The header: a black plastic shroud, then the pins. Odd pins on one row, even on the other.
          {
            type: 'box',
            x: 5.5,
            y: 47.5,
            z: 1.6,
            w: 51,
            d: 5.4,
            h: 2.4,
            tone: 'ink',
            fill: 'solid',
            tag: 'GPIO header',
            label: 'The 40-pin GPIO header',
          },
          {
            type: 'repeat',
            count: 20,
            dx: pitch,
            from: 1,
            by: 2,
            shapes: [{ ...pin(1), tone: 'gold', label: 'Pin {n}' }],
          },
          {
            type: 'repeat',
            count: 20,
            dx: pitch,
            from: 2,
            by: 2,
            shapes: [{ ...pin(2), tone: 'gold', label: 'Pin {n}' }],
          },
          // Power and ground stand a little taller and take their own tone.
          ...SPECIAL.map(([n, tone]) => ({
            ...pin(n),
            h: 7.4,
            tone,
            fill: 'solid',
            label: `Pin ${n}, ${tone === 'warn' ? '3.3 volts' : tone === 'danger' ? '5 volts' : 'ground'}`,
          })),
          {
            type: 'box',
            x: 26,
            y: 20,
            z: 1.6,
            w: 14,
            d: 14,
            h: 1.4,
            tone: 'info',
            fill: 'solid',
            depth: 1,
            tag: 'CPU',
            label: 'Broadcom BCM2711',
          },
          {
            type: 'box',
            x: 44,
            y: 22,
            z: 1.6,
            w: 12,
            d: 10,
            h: 1.1,
            tone: 'muted',
            fill: 'solid',
            tag: 'RAM',
            label: 'LPDDR4 memory',
          },
          {
            type: 'box',
            x: 2,
            y: 22,
            z: 1.6,
            w: 14,
            d: 10,
            h: 2.6,
            tone: 'muted',
            fill: 'soft',
            tag: 'Wi-Fi and Bluetooth',
            label: 'Wireless module',
          },
          {
            type: 'box',
            x: 66,
            y: 2,
            z: 1.6,
            w: 19,
            d: 14,
            h: 15,
            tone: 'muted',
            fill: 'soft',
            depth: 1,
            tag: 'USB 3.0',
            label: 'Two USB 3.0 ports',
          },
          {
            type: 'box',
            x: 66,
            y: 19,
            z: 1.6,
            w: 19,
            d: 14,
            h: 15,
            tone: 'muted',
            fill: 'soft',
            depth: 1,
            tag: 'USB 2.0',
            label: 'Two USB 2.0 ports',
          },
          {
            type: 'box',
            x: 64,
            y: 36,
            z: 1.6,
            w: 21,
            d: 16,
            h: 13.5,
            tone: 'accent',
            fill: 'soft',
            depth: 1,
            tag: 'Ethernet',
            label: 'Gigabit Ethernet',
          },
          {
            type: 'box',
            x: 8,
            y: 0,
            z: 1.6,
            w: 9,
            d: 7,
            h: 3.2,
            tone: 'warn',
            fill: 'soft',
            tag: 'USB-C power',
            label: 'Power in, 5 volts',
          },
          {
            type: 'box',
            x: 22,
            y: 0,
            z: 1.6,
            w: 14,
            d: 7,
            h: 3.2,
            tone: 'ink',
            fill: 'soft',
            tag: 'Micro-HDMI',
            label: 'Two micro-HDMI ports',
          },
          {
            type: 'cylinder',
            x: 47,
            y: 4,
            z: 1.6,
            r: 3,
            h: 6.5,
            tone: 'ink',
            fill: 'solid',
            tag: 'Audio jack',
            label: '3.5 mm audio and video',
          },
          {
            type: 'box',
            x: 0,
            y: 36,
            z: 1.6,
            w: 4,
            d: 22,
            h: 2,
            tone: 'gold',
            fill: 'soft',
            tag: 'SD card slot',
            label: 'microSD slot, underneath',
          },
        ],
      },
      {
        type: 'text',
        text: 'Pin 1 is the square one nearest the corner. Gold is plain GPIO, orange 3.3 volts, red 5 volts and grey ground.',
        tone: 'muted',
      },
    ],
  };
};

/* ------------------------------------------------------------------ a city map */

/**
 * The Gold Coast as a schematic: the coast, the motorway, the towns in order from the north, and callouts at the side
 * with leader lines that do not cross one another. Flat shapes only, on graph paper.
 */
const cityMap = (hard: boolean, title: string) => {
  const towns: [string, number, number, boolean][] = [
    ['Southport', 196, 118, false],
    ['Surfers Paradise', 232, 178, true],
    ['Broadbeach', 262, 226, false],
    ['Burleigh Heads', 294, 276, false],
    ['Coolangatta and the airport', 342, 344, true],
  ];
  return {
    title: word(hard, 'Where the Gold Coast sits, and the towns along it', title),
    blocks: [
      {
        type: 'sketch',
        title: 'The coast from Southport to Coolangatta (schematic, not to scale)',
        w: 640,
        h: 420,
        ground: 'grid',
        shapes: [
          // The sea is a soft band east of the coast; the land is left bare.
          {
            type: 'path',
            d: 'M 150 20 C 190 70 170 110 200 150 C 230 190 250 230 275 260 C 300 290 330 330 372 400 L 640 400 L 640 20 Z',
            fill: 'soft',
            tone: 'info',
            group: 'sea',
            label: 'The Coral Sea',
          },
          {
            type: 'path',
            d: 'M 150 20 C 190 70 170 110 200 150 C 230 190 250 230 275 260 C 300 290 330 330 372 400',
            tone: 'info',
            group: 'sea',
            label: 'The coast',
          },
          {
            type: 'text',
            x: 520,
            y: 70,
            text: 'Coral Sea',
            size: 'l',
            tone: 'info',
            anchor: 'middle',
            group: 'sea',
          },
          // The motorway runs inland, parallel to the coast.
          {
            type: 'path',
            d: 'M 128 30 C 160 80 140 130 170 170 C 200 210 220 250 246 290 C 272 328 300 362 330 410',
            tone: 'muted',
            dash: true,
            group: 'road',
            label: 'Pacific Motorway (M1)',
          },
          {
            type: 'text',
            x: 214,
            y: 306,
            text: 'M1',
            size: 's',
            tone: 'muted',
            anchor: 'middle',
            group: 'road',
          },
          // A route from the airport to Surfers Paradise, with an arrowhead at each end.
          {
            type: 'line',
            x1: 342,
            y1: 344,
            x2: 232,
            y2: 178,
            tone: 'accent',
            dash: 'dot',
            arrow: 'both',
            group: 'route',
            label: 'About 25 minutes by road',
          },
          ...towns.flatMap(([name, x, y, big], i) => [
            {
              type: 'circle',
              cx: x,
              cy: y,
              r: big ? 9 : 6,
              fill: big ? 'radial' : 'solid',
              tone: big ? 'gold' : 'ink',
              depth: 1,
              tag: name,
              label: name,
              group: `town${i}`,
            },
          ]),
          {
            type: 'line',
            x1: 40,
            y1: 396,
            x2: 140,
            y2: 396,
            tone: 'ink',
            arrow: 'both',
            label: 'About 40 kilometres across the whole map',
          },
          { type: 'text', x: 90, y: 386, text: '40 km', size: 's', anchor: 'middle', tone: 'muted' },
        ],
      },
    ],
  };
};

/* ------------------------------------------------------------------ a part on a ruler, and one on dots */

const ruler = {
  title: 'A bracket on a ruler',
  blocks: [
    {
      type: 'sketch',
      title: 'An L bracket, in millimetres',
      w: 480,
      h: 280,
      ground: 'ruler',
      shapes: [
        {
          type: 'box',
          x: 0,
          y: 0,
          w: 60,
          d: 30,
          h: 6,
          tone: 'info',
          fill: 'solid',
          tag: 'Base plate, 60 by 30',
          depth: 1,
        },
        {
          type: 'box',
          x: 0,
          y: 0,
          z: 6,
          w: 6,
          d: 30,
          h: 40,
          tone: 'info',
          fill: 'solid',
          tag: 'Upright, 40 tall',
        },
        {
          type: 'cylinder',
          x: 40,
          y: 15,
          z: 6,
          r: 4,
          h: 3,
          tone: 'gold',
          fill: 'solid',
          tag: 'M8 bolt head',
        },
      ],
    },
  ],
};

const dots = {
  title: 'A flow on dots',
  blocks: [
    {
      type: 'sketch',
      title: 'Request, check, answer',
      w: 480,
      h: 160,
      ground: 'dots',
      shapes: [
        {
          type: 'rect',
          x: 20,
          y: 50,
          w: 110,
          h: 56,
          r: 10,
          fill: 'soft',
          tone: 'info',
          depth: 1,
          group: 'a',
        },
        { type: 'text', x: 75, y: 84, text: 'Request', anchor: 'middle', group: 'a' },
        { type: 'line', x1: 130, y1: 78, x2: 180, y2: 78, arrow: true, tone: 'muted', group: 'ab' },
        {
          type: 'rect',
          x: 180,
          y: 50,
          w: 110,
          h: 56,
          r: 10,
          fill: 'soft',
          tone: 'warn',
          depth: 1,
          group: 'b',
        },
        { type: 'text', x: 235, y: 84, text: 'Check', anchor: 'middle', group: 'b' },
        { type: 'line', x1: 290, y1: 78, x2: 340, y2: 78, arrow: true, tone: 'muted', group: 'bc' },
        {
          type: 'rect',
          x: 340,
          y: 50,
          w: 120,
          h: 56,
          r: 10,
          fill: 'soft',
          tone: 'success',
          depth: 1,
          group: 'c',
        },
        { type: 'text', x: 400, y: 84, text: 'Answer', anchor: 'middle', group: 'c' },
      ],
    },
  ],
};

export default defineStories({
  id: 'surfaces.compose-sketch',
  title: 'Surface: compose sketch (solids, callouts and grounds)',
  minTile: [260, 900],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: na('A drawing is built from its stored spec at once; only its own small chunk loads.'),
    empty: na('A sketch with no shapes is refused by the checker, so it is never drawn empty.'),
    error: () =>
      show({
        blocks: [
          { type: 'text', text: 'A box with no depth is refused, and the card says why:' },
          { type: 'sketch', view: 'iso', w: 200, h: 120, shapes: [{ type: 'box', x: 0, y: 0, w: 10 }] },
        ],
      }),
    partial: na('A drawing is whole or refused; one wrong shape is not drawn half-wrong.'),
    cancelled: na('A card cannot be cancelled; the person simply does not use it.'),
    offline: na('A drawing needs no network.'),
    private: (ctx) => show(dots_(ctx.hard, ctx.str.title)),
    noKey: na('Drawing a card calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a card calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing a card calls no model, so no model can be unavailable.'),
    'raspberry-pi-header': (ctx) => show(pi(ctx.hard, ctx.str.title)),
    'city-map': (ctx) => show(cityMap(ctx.hard, ctx.str.title)),
    'part-on-a-ruler': () => show(ruler),
    'flow-on-dots': () => show(dots),
    'high-contrast': (ctx) => (
      <Attr name="data-contrast" value="high">
        {show(cityMap(ctx.hard, ctx.str.title))}
      </Attr>
    ),
    'reduced-motion': (ctx) => (
      <Attr name="data-motion" value="reduced">
        {show(pi(ctx.hard, ctx.str.title))}
      </Attr>
    ),
  },
});

/** The dots drawing with a title that may be an awkward string. */
function dots_(hard: boolean, title: string) {
  return { ...dots, title: word(hard, dots.title, title) };
}
