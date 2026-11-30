/**
 * ------------------------------------------------------------------
 *  Title    |  Motion intents
 *  Ref      |  D11, DX4 · docs/motion.md · DX1 §09 (Motion), §04, §05
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The one list of the ways things move, named by what
 *           |  they mean. A component asks for an intent ("arrive"),
 *           |  never for a spring; each world turns it into its own
 *           |  motion. Adding a feature means picking one of these.
 *  How      |  Each intent says, for Day and for Night, what the person
 *           |  sees, how long it takes (ms, so every refresh rate feels
 *           |  the same), whether it moves on a spring and how much it
 *           |  may overshoot (only Lift and settle does), the curve of
 *           |  everything else, and how far it travels. Then its
 *           |  Reduced motion form (no movement, a fade of 120 ms or
 *           |  less), its Still form (only what carries meaning; an
 *           |  instant change or a fade under 120 ms), what each
 *           |  fidelity mode keeps, and its frame budget, the same
 *           |  numbers as scripts/perf/budgets.json (EF1).
 *  Note     |  Day springs are stiff and well damped; Night's are
 *           |  looser and longer. Layered intents ("Nearer moves
 *           |  faster") give two times: the nearest layers (4 and up)
 *           |  and the work layer (2). To add an intent, see
 *           |  docs/motion.md.
 * ------------------------------------------------------------------
 */

import type { Fidelity } from '../theme';

export const INTENT_NAMES = [
  'respond',
  'arrive',
  'withdraw',
  'lift',
  'acknowledge',
  'think',
  'stream',
  'handoff',
  'transform',
  'alert',
] as const;

export type IntentName = (typeof INTENT_NAMES)[number];

export type Bezier = readonly [number, number, number, number];

/**
 * What a movement is made of. move: transforms (travel, scale); fade: opacity; light: glow, bloom and ink
 * spreading (a light layer's opacity, never an animated filter); trace: a line drawn between two places;
 * loop: something that repeats while work is actually running (drift, breathing).
 */
export type Channel = 'move' | 'fade' | 'light' | 'trace' | 'loop';

/** How far an intent travels, in px, or how much it scales (1 is its own size). */
export interface Travel {
  x?: number;
  y?: number;
  scale?: number;
}

export interface WorldMotion {
  /** What the person sees, in words. */
  look: string;
  /** How long it reads as taking, in ms. Layered: [nearest (layer 4 and up), work layer (2)]. */
  ms: number | readonly [near: number, work: number];
  /** Movement on a spring with this damping ratio (1: no overshoot), or null: a tween on `ease`. */
  spring: { ratio: number } | null;
  /** The curve of what is not on the spring: opacity, light, a trace drawing in. */
  ease: Bezier;
  travel: Travel;
  /** One beat of a loop, for intents that loop while work runs (Think). */
  loopMs?: number;
}

/** A form that does not move: a fade of `ms`, an instant change, or the full form's non-moving part kept. */
export interface QuietForm {
  kind: 'fade' | 'instant' | 'keep';
  ms: number;
  look: string;
}

export interface FrameBudget {
  /** Frames the governor would call slow (state/prefs.ts frameIsSlow), as a percentage of the intent's frames. */
  slowFramePct: number;
  /** Main-thread work per frame while it plays, in ms. */
  mainMsPerFrame: number;
}

export interface IntentSpec {
  name: IntentName;
  /** The name a person reads in the docs and the gallery. */
  label: string;
  means: string;
  day: WorldMotion;
  night: WorldMotion;
  reduced: QuietForm;
  still: QuietForm;
  /** The channels each fidelity mode keeps. Meaning and layout never change between modes. */
  fidelity: Readonly<Record<Fidelity, readonly Channel[]>>;
  budget: FrameBudget;
  /** It repeats, and only while the work it shows is running. */
  loops: boolean;
  /** Where it is used today or will be: the place to look for an example. */
  examples: readonly string[];
}

/** Curves (cubic-bezier). */
export const CURVE = {
  /** Most arrivals and fades: quick to start, long to settle. */
  out: [0.23, 1, 0.32, 1],
  /** Leaving: picks up speed as it goes. */
  in: [0.4, 0, 1, 1],
  /** Travelling from one place to another. */
  inOut: [0.65, 0, 0.35, 1],
  /** A seal pressing down: lands with weight. */
  press: [0.2, 0.8, 0.2, 1],
} as const satisfies Record<string, Bezier>;

// TODO(phase-5): UR2: the composer's glowing edge while AI works is Think's light on the composer, and it must
// claim attention from the arbiter (one bold move per view) before it is drawn; the arbiter does not exist yet.
// TODO(phase-6): Pro seam.
export const INTENTS: Readonly<Record<IntentName, IntentSpec>> = {
  respond: {
    name: 'respond',
    label: 'Respond',
    means: 'A press or hover answered',
    day: {
      look: 'The surface dips into its contact shadow',
      ms: 40,
      spring: null,
      ease: CURVE.out,
      travel: { y: 1, scale: 0.985 },
    },
    night: {
      look: 'The edge brightens',
      ms: 45,
      spring: null,
      ease: CURVE.out,
      travel: { scale: 0.99 },
    },
    reduced: { kind: 'keep', ms: 40, look: 'Colour and edge change only; no dip' },
    still: { kind: 'instant', ms: 0, look: 'Colour changes at once' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light'],
      beautiful: ['move', 'fade', 'light'],
    },
    budget: { slowFramePct: 2, mainMsPerFrame: 2 },
    loops: false,
    examples: ['Buttons, rows and tiles on hover and press (the press scale tokens)'],
  },
  arrive: {
    name: 'arrive',
    label: 'Arrive',
    means: 'Something new appears',
    day: {
      look: 'Settles from slightly above',
      ms: [180, 240],
      spring: { ratio: 1 },
      ease: CURVE.out,
      travel: { y: -6 },
    },
    night: {
      look: 'Fades up with light',
      ms: [220, 300],
      spring: { ratio: 1 },
      ease: CURVE.out,
      travel: { y: -3 },
    },
    reduced: { kind: 'fade', ms: 120, look: 'A short fade in place' },
    still: { kind: 'fade', ms: 80, look: 'A quick fade in place' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light'],
      beautiful: ['move', 'fade', 'light'],
    },
    budget: { slowFramePct: 5, mainMsPerFrame: 3 },
    loops: false,
    examples: ['The object menu opening', 'The Drawer and its sheet opening', 'A new tile'],
  },
  withdraw: {
    name: 'withdraw',
    label: 'Withdraw',
    means: 'Chrome no longer needed',
    day: { look: 'Lowers and fades', ms: 140, spring: null, ease: CURVE.in, travel: { y: 4 } },
    night: { look: 'Dims out', ms: 160, spring: null, ease: CURVE.in, travel: {} },
    reduced: { kind: 'fade', ms: 100, look: 'A short fade out' },
    still: { kind: 'instant', ms: 0, look: 'Gone at once' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade'],
      beautiful: ['move', 'fade'],
    },
    budget: { slowFramePct: 6, mainMsPerFrame: 2 },
    loops: false,
    examples: ['The object menu closing', 'The Drawer closing; Esc reverses the way a layer came'],
  },
  lift: {
    name: 'lift',
    label: 'Lift and settle',
    means: 'Drag and drop',
    day: {
      look: 'The shadow grows and offsets; lands with a small overshoot',
      ms: 260,
      spring: { ratio: 0.8 },
      ease: CURVE.out,
      travel: { scale: 1.03 },
    },
    night: {
      look: 'The bloom grows; lands as the light settles',
      ms: 340,
      spring: { ratio: 0.72 },
      ease: CURVE.out,
      travel: { scale: 1.03 },
    },
    reduced: {
      kind: 'fade',
      ms: 120,
      look: 'Follows the pointer; lands in place, its shadow fading back',
    },
    still: { kind: 'instant', ms: 0, look: 'Follows the pointer; lands in place' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light'],
      beautiful: ['move', 'fade', 'light'],
    },
    budget: { slowFramePct: 2, mainMsPerFrame: 2 },
    loops: false,
    examples: ['useLiftDrag: tiles, panes and cards picked up and dropped'],
  },
  acknowledge: {
    name: 'acknowledge',
    label: 'Acknowledge',
    means: 'Approved, saved, sent',
    day: {
      look: 'The seal presses down; ink spreads',
      ms: 280,
      spring: null,
      ease: CURVE.press,
      travel: { scale: 1.12 },
    },
    night: {
      look: 'The seal lights from its centre outwards',
      ms: 340,
      spring: null,
      ease: CURVE.out,
      travel: { scale: 0.9 },
    },
    reduced: { kind: 'fade', ms: 120, look: 'The seal fades in' },
    still: { kind: 'instant', ms: 0, look: 'The seal is shown' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light'],
      beautiful: ['move', 'fade', 'light'],
    },
    budget: { slowFramePct: 5, mainMsPerFrame: 3 },
    loops: false,
    examples: ['A saved note', 'An approval answered', 'A claim that holds'],
  },
  think: {
    name: 'think',
    label: 'Think',
    means: 'Working, no output yet',
    day: {
      look: 'The crescent waxes, a step at a time; the shadow drifts',
      ms: 400,
      spring: null,
      ease: CURVE.inOut,
      travel: {},
      loopMs: 7000,
    },
    night: {
      look: 'The crescent waxes, a step at a time; the edge breathes',
      ms: 480,
      spring: null,
      ease: CURVE.inOut,
      travel: {},
      loopMs: 3600,
    },
    reduced: { kind: 'fade', ms: 120, look: 'The crescent fills step by step; nothing drifts' },
    still: { kind: 'instant', ms: 0, look: 'The crescent shows the steps done' },
    // The crescent growing is a trace (a stroke drawn further), so it is kept everywhere. Balanced draws "the
    // same motion" as Beautiful (DX1 §10) with softer light; Performance keeps the steps and drops the loop.
    fidelity: {
      performance: ['fade', 'trace'],
      balanced: ['fade', 'trace', 'light', 'loop'],
      beautiful: ['fade', 'trace', 'light', 'loop'],
    },
    budget: { slowFramePct: 2, mainMsPerFrame: 1.5 },
    loops: true,
    examples: [
      'A model warming up',
      'A long run before its first words',
      'The mark while work runs (markMotion)',
      'Never a spinner',
    ],
  },
  stream: {
    name: 'stream',
    label: 'Stream',
    means: 'Text arriving',
    day: {
      look: 'Ink flows along the line; no flashing cursor',
      ms: 140,
      spring: null,
      ease: CURVE.out,
      travel: {},
    },
    night: {
      look: 'Light runs ahead of the words; the newest glow, then cool',
      ms: 220,
      spring: null,
      ease: CURVE.out,
      travel: {},
    },
    reduced: { kind: 'keep', ms: 100, look: 'New words fade in; no glow' },
    still: { kind: 'instant', ms: 0, look: 'New words appear' },
    fidelity: {
      performance: ['fade'],
      balanced: ['fade', 'light'],
      beautiful: ['fade', 'light'],
    },
    budget: { slowFramePct: 2, mainMsPerFrame: 3 },
    loops: false,
    examples: ['RunningInk: answers and terminal output, one running line'],
  },
  handoff: {
    name: 'handoff',
    label: 'Hand off',
    means: 'Work passes between agents or tiles',
    day: {
      look: 'A pigment trace between the two tiles',
      ms: 900,
      spring: null,
      ease: CURVE.inOut,
      travel: {},
    },
    night: {
      look: 'A beacon travels from tile to tile',
      ms: 1000,
      spring: null,
      ease: CURVE.inOut,
      travel: {},
    },
    reduced: {
      kind: 'fade',
      ms: 120,
      look: 'The trace shows at once and fades; the receiving tile says what it got',
    },
    still: { kind: 'instant', ms: 0, look: 'The receiving tile says what it got' },
    fidelity: {
      performance: ['move', 'fade', 'trace'],
      balanced: ['move', 'fade', 'trace', 'light'],
      beautiful: ['move', 'fade', 'trace', 'light'],
    },
    budget: { slowFramePct: 3, mainMsPerFrame: 2 },
    loops: false,
    examples: ['handoffPath: one agent passing work to another, a flow step to the next'],
  },
  transform: {
    name: 'transform',
    label: 'Transform',
    means: 'The same thing changes shape',
    day: { look: 'A morph, never a swap', ms: 260, spring: { ratio: 1 }, ease: CURVE.out, travel: {} },
    night: {
      look: 'A morph, light carried across',
      ms: 340,
      spring: { ratio: 1 },
      ease: CURVE.out,
      travel: {},
    },
    reduced: { kind: 'fade', ms: 120, look: 'A short cross-fade between the two shapes' },
    still: { kind: 'fade', ms: 90, look: 'A quick cross-fade' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light'],
      beautiful: ['move', 'fade', 'light'],
    },
    budget: { slowFramePct: 5, mainMsPerFrame: 3 },
    loops: false,
    examples: ['The Drawer tab line', 'A chip into a panel, a row into a page (morph)', 'Number tickers'],
  },
  alert: {
    name: 'alert',
    label: 'Alert',
    means: 'Needs you, or something went wrong',
    day: {
      look: 'Amber or red with its notch; one firm pulse',
      ms: 260,
      spring: null,
      ease: CURVE.out,
      travel: { scale: 1.3 },
    },
    night: {
      look: 'The edge flickers once; holds amber or red',
      ms: 300,
      spring: null,
      ease: CURVE.out,
      travel: {},
    },
    reduced: { kind: 'fade', ms: 120, look: 'The notch shows; no pulse or flicker' },
    still: { kind: 'instant', ms: 0, look: 'The notch shows' },
    fidelity: {
      performance: ['move', 'fade'],
      balanced: ['move', 'fade', 'light', 'trace'],
      beautiful: ['move', 'fade', 'light', 'trace'],
    },
    budget: { slowFramePct: 5, mainMsPerFrame: 2 },
    loops: false,
    examples: ['A failed step', 'A spend cap reached', 'Never loops'],
  },
};

/**
 * Looks that bring their own feel (DESIGN, the eight themes): Ivory and Maroon silk settle longer and softer,
 * Sandstone crisper, Chalk paper quick and dry. A factor on the full form's time, kept inside 0.85 to 1.2.
 */
export const LOOK_FEEL: Readonly<Record<string, number>> = {
  'ivory-silk': 1.2,
  'maroon-silk': 1.2,
  sandstone: 0.9,
  'chalk-paper': 0.85,
};

/** Performance draws plainer, shorter motion (DX1 §10): this factor on the full form's time. */
export const PERFORMANCE_PACE = 0.85;

/** The ceiling on every Reduced and Still fade (prefs.css caps CSS durations at the same 120 ms). */
export const QUIET_MAX_MS = 120;
