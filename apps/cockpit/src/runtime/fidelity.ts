/**
 * ------------------------------------------------------------------
 *  Title    |  Fidelity: Performance, Balanced or Beautiful
 *  Ref      |  FG1 · DESIGN.md §5 (Depth, Fidelity)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One answer to "how richly is this drawn": Performance
 *           |  keeps only shapes that carry meaning, Balanced adds
 *           |  static texture and blur on bars, Beautiful adds frosted
 *           |  glass and slow drift. A mode changes how things are
 *           |  drawn, never the layout or what anything means.
 *  How      |  Auto reads this computer (the graphics adapters the
 *           |  desktop shell lists, the renderer the page really draws
 *           |  with, memory, cores, refresh rate, pixel ratio, power,
 *           |  Reduced transparency and Reduced motion) and picks a
 *           |  mode for the mains and one for the battery. A remote
 *           |  desktop, a web view without graphics compositing and a
 *           |  software renderer start in Performance. A window moved
 *           |  to a display on another graphics card picks again.
 *           |  The frame governor (state/prefs.ts) eases down inside
 *           |  Auto, one step at a time. Others read the mode here,
 *           |  never from the document. applyFidelity() writes
 *           |  data-fid and data-fx, letting a finite move that is
 *           |  already running finish in the old mode first.
 *  Note     |  The picked mode is remembered (FIDELITY_KEY) so the next
 *           |  start paints it before the first frame (BOOT_SCRIPT).
 *           |  TODO(phase-6): the per-display pick reads the renderer
 *           |  the page draws with; the desktop shell does not yet say
 *           |  which adapter drives which display.
 * ------------------------------------------------------------------
 */

import { FIDELITY_KEY } from '@nvx/aperture';
import { create } from 'zustand';
import { devWarn } from './safe';

export const MODES = ['performance', 'balanced', 'beautiful'] as const;
export type Mode = (typeof MODES)[number];
export type Choice = 'auto' | Mode;

export const MODE_LABEL: Record<Mode, string> = {
  performance: 'Performance',
  balanced: 'Balanced',
  beautiful: 'Beautiful',
};

/** What each mode keeps and drops, for the help mark and the tests. */
export const MODE_DETAIL: Record<Mode, string> = {
  performance:
    'Only shapes that carry meaning: a contact shadow and a hairline. No blur, texture, cast or drift.',
  balanced: 'Static texture, clouds, pools of light and casts, and blur on bars. Nothing drifts.',
  beautiful: 'Everything in Balanced, plus frosted glass tiles, faint stars, motes and slow drift.',
};

/** What the desktop shell knows and the page cannot (apps/desktop/src-tauri/src/hardware.rs). */
export interface DesktopHardware {
  gpus: string[];
  remote: boolean;
  compositing: boolean;
}

export interface Battery {
  charging: boolean;
  /** 0 to 1. */
  level: number;
}

/** Everything the pick reads. */
export interface Facts {
  /** Adapters the desktop shell listed, if it is the shell. */
  gpus: string[];
  /** The renderer the page draws with (the display it is on), when the browser says. */
  renderer?: string | undefined;
  memoryGb?: number | undefined;
  cores?: number | undefined;
  refreshHz?: number | undefined;
  dpr: number;
  /** Null: the browser gives no battery reading (a desktop computer, or Firefox and Safari). */
  battery: Battery | null;
  reducedTransparency: boolean;
  reducedMotion: boolean;
  remote: boolean;
  /** False when the web view cannot composite on the graphics card. */
  compositing: boolean;
}

export interface Pick {
  /** The mode on mains power. */
  plugged: Mode;
  /** The mode on battery. */
  battery: Mode;
  /** Plain words for why, for a tooltip. */
  why: string;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;
const DISCRETE = /nvidia|geforce|rtx|gtx|quadro|radeon\s*(rx|pro)|arc\s*[ab]\d|apple\s*(m\d|gpu)/i;
const INTEGRATED = /intel|uhd|iris|radeon\(tm\)\s*graphics|radeon graphics|vega\s*\d|adreno|mali/i;

const rank = (m: Mode) => MODES.indexOf(m);

/** Pure: the hardware in, the two modes out. */
export function pickMode(f: Facts): Pick {
  const gpu = (f.renderer ?? f.gpus.join(' ')).trim();
  let plugged: Mode;
  let why: string;
  if (f.remote) {
    plugged = 'performance';
    why = 'this is a remote desktop session';
  } else if (!f.compositing) {
    plugged = 'performance';
    why = 'this window cannot draw on the graphics card';
  } else if (gpu && SOFTWARE.test(gpu)) {
    plugged = 'performance';
    why = 'the graphics are drawn in software';
  } else if ((f.memoryGb ?? 8) <= 2 || (f.cores ?? 4) <= 2) {
    plugged = 'performance';
    why = 'this computer has little memory or few cores';
  } else {
    const discrete = DISCRETE.test(gpu);
    const integrated = INTEGRATED.test(gpu) && !discrete;
    const big = (f.memoryGb ?? 8) >= 8 && (f.cores ?? 4) >= 8;
    const heavy = (f.refreshHz ?? 60) >= 120 || f.dpr >= 3;
    if (discrete) {
      plugged = 'beautiful';
      why = 'this computer has a dedicated graphics card';
    } else if (!integrated && big && !heavy) {
      // No dedicated card named, but nothing says built-in graphics either, on a machine with room to spare.
      plugged = 'beautiful';
      why = 'this computer has plenty of memory and cores';
    } else {
      plugged = 'balanced';
      why = integrated ? 'this computer uses built-in graphics' : 'this is a middling setup for glass';
    }
  }
  // Frosted glass and drift are the two things these settings ask to be without.
  if ((f.reducedTransparency || f.reducedMotion) && rank(plugged) > rank('balanced')) {
    plugged = 'balanced';
    why = 'your system asks for less transparency or motion';
  }
  const b = f.battery;
  let battery: Mode = plugged === 'beautiful' ? 'balanced' : plugged;
  if (b && !b.charging && b.level <= 0.2) battery = 'performance';
  return { plugged, battery, why };
}

/** The mode Auto is on right now. */
export const autoModeOf = (p: Pick, onBattery: boolean): Mode => (onBattery ? p.battery : p.plugged);

/** `n` steps down from `mode`, never below Performance. */
export function stepDown(mode: Mode, n: number): Mode {
  return MODES[Math.max(0, rank(mode) - Math.max(0, n))] as Mode;
}

/** How many steps the governor has to give from here. */
export const stepsAvailable = (mode: Mode): number => rank(mode);

/** The mode in force: a fixed choice stands; Auto is what was picked, eased down by the governor. */
export function resolveMode(choice: Choice, auto: Mode, eased: number): Mode {
  return choice === 'auto' ? stepDown(auto, eased) : choice;
}

/** The live caption under the Effects row. */
export function caption(p: Pick): string {
  const a = MODE_LABEL[p.plugged];
  const b = MODE_LABEL[p.battery];
  return p.plugged === p.battery
    ? `Auto uses ${a} on this computer.`
    : `Auto uses ${a} on this computer and ${b} on battery.`;
}

// ---- the store the rest of the Cockpit reads ----

interface FidelityState {
  facts: Facts | null;
  pick: Pick;
  onBattery: boolean;
  /** The mode Auto is on, before the governor eases it. */
  auto: Mode;
}

const FIRST: Pick = { plugged: 'balanced', battery: 'balanced', why: 'nothing has been read yet' };

export const useFidelity = create<FidelityState>(() => ({
  facts: null,
  pick: FIRST,
  onBattery: false,
  auto: 'balanced',
}));

/** What Auto is on now, for lookOf and the governor. */
export const autoMode = (): Mode => {
  // Before startFidelity has read the machine, Auto is Balanced: the quiet default for a cell or a harness.
  if (useFidelity.getState().facts === null)
    devWarn(
      'fidelity.unread',
      'autoMode: the fidelity governor has not read this machine (startFidelity), so Auto is Balanced.',
    );
  return useFidelity.getState().auto;
};

/** Take new facts: pick again and publish. */
export function setFacts(f: Facts): Pick {
  const pick = pickMode(f);
  const onBattery = !!f.battery && !f.battery.charging;
  useFidelity.setState({ facts: f, pick, onBattery, auto: autoModeOf(pick, onBattery) });
  return pick;
}

// ---- reading the machine ----

export interface Env {
  hardware(): DesktopHardware | undefined;
  /** The renderer the page draws with. */
  renderer(): string | undefined;
  memoryGb(): number | undefined;
  cores(): number | undefined;
  dpr(): number;
  refreshHz(): Promise<number | undefined>;
  battery(): Promise<(Battery & { watch?: (fn: () => void) => () => void }) | null>;
  query(q: 'transparency' | 'motion'): boolean;
  /** Changes when the window lands on another display. */
  display(): string;
}

export async function readFacts(env: Env): Promise<Facts> {
  const hw = env.hardware();
  const [refreshHz, battery] = await Promise.all([
    env.refreshHz().catch(() => undefined),
    env.battery().catch(() => null),
  ]);
  return {
    gpus: hw?.gpus ?? [],
    renderer: env.renderer(),
    memoryGb: env.memoryGb(),
    cores: env.cores(),
    refreshHz,
    dpr: env.dpr(),
    battery: battery ? { charging: battery.charging, level: battery.level } : null,
    reducedTransparency: env.query('transparency'),
    reducedMotion: env.query('motion'),
    remote: hw?.remote ?? false,
    compositing: hw?.compositing ?? true,
  };
}

/** The renderer name the browser gives for WebGL, in a context that is released at once. */
function glRenderer(): string | undefined {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl') ?? c.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'software';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : undefined;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return undefined;
  }
}

/** The shortest of a few frames, as a rate. Resolves undefined when the page is not drawing (hidden). */
function measureHz(): Promise<number | undefined> {
  return new Promise((resolve) => {
    let last = 0;
    let best = Number.POSITIVE_INFINITY;
    let n = 0;
    const done = setTimeout(() => resolve(undefined), 800);
    const tick = (t: number) => {
      if (last && t - last > 2) best = Math.min(best, t - last);
      last = t;
      if (++n < 12) requestAnimationFrame(tick);
      else {
        clearTimeout(done);
        resolve(Number.isFinite(best) ? Math.round(1000 / best) : undefined);
      }
    };
    requestAnimationFrame(tick);
  });
}

type BatteryManager = {
  charging: boolean;
  level: number;
  addEventListener: (t: string, f: () => void) => void;
  removeEventListener: (t: string, f: () => void) => void;
};

export const pageEnv: Env = {
  hardware: () =>
    (window as Window & { __NVX_DESKTOP__?: { hardware?: DesktopHardware } }).__NVX_DESKTOP__?.hardware,
  renderer: glRenderer,
  memoryGb: () => (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  cores: () => navigator.hardwareConcurrency,
  dpr: () => window.devicePixelRatio || 1,
  refreshHz: measureHz,
  battery: async () => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
    const b = await nav.getBattery?.();
    if (!b) return null;
    return {
      get charging() {
        return b.charging;
      },
      get level() {
        return b.level;
      },
      watch: (fn) => {
        b.addEventListener('chargingchange', fn);
        b.addEventListener('levelchange', fn);
        return () => {
          b.removeEventListener('chargingchange', fn);
          b.removeEventListener('levelchange', fn);
        };
      },
    };
  },
  query: (q) =>
    window.matchMedia(
      q === 'transparency' ? '(prefers-reduced-transparency: reduce)' : '(prefers-reduced-motion: reduce)',
    ).matches,
  display: () => {
    const s = window.screen as Screen & { availLeft?: number; availTop?: number };
    return [s.width, s.height, s.availLeft ?? 0, s.availTop ?? 0, window.devicePixelRatio || 1].join('x');
  },
};

/**
 * Read the machine now, and again when power changes, the system's transparency or motion setting changes, or
 * the window lands on another display. Returns a cleanup. `settleMs` is how long a resize must be quiet first.
 */
export function startFidelity(env: Env = pageEnv, settleMs = 300): () => void {
  let stopped = false;
  let shown = env.display();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unwatchBattery: (() => void) | undefined;
  const read = async () => {
    const f = await readFacts(env);
    if (!stopped) setFacts(f);
  };
  void read();
  void env
    .battery()
    .then((b) => {
      if (!stopped) unwatchBattery = b?.watch?.(() => void read());
    })
    .catch(() => undefined);
  const mqs =
    typeof window.matchMedia === 'function'
      ? ['(prefers-reduced-transparency: reduce)', '(prefers-reduced-motion: reduce)'].map((q) =>
          window.matchMedia(q),
        )
      : [];
  const again = () => void read();
  for (const mq of mqs) mq.addEventListener('change', again);
  // A window dragged to another display fires resize (the size or pixel ratio changes) or only moves.
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const now = env.display();
      if (now === shown) return;
      shown = now;
      void read();
    }, settleMs);
  };
  window.addEventListener('resize', moved);
  window.addEventListener('focus', moved);
  return () => {
    stopped = true;
    clearTimeout(timer);
    unwatchBattery?.();
    for (const mq of mqs) mq.removeEventListener('change', again);
    window.removeEventListener('resize', moved);
    window.removeEventListener('focus', moved);
  };
}

// ---- drawing the mode on the document ----

/** Remember the mode for the next start, so the first paint wears it. */
export function rememberFidelity(mode: Mode): void {
  try {
    localStorage.setItem(FIDELITY_KEY, JSON.stringify({ v: 1, fid: mode }));
  } catch {
    /* private mode: the next start picks again */
  }
}

/** The longest a mode change waits for a move that is already under way. */
export const SETTLE_MAX_MS = 400;

/** Finite animations and transitions running now: the moves a change of mode must not cut short. */
export function runningMoves(doc: Document = document): Promise<unknown>[] {
  if (typeof doc.getAnimations !== 'function') return [];
  return doc
    .getAnimations()
    .filter(
      (a) =>
        a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY,
    )
    .map((a) => a.finished.catch(() => undefined));
}

let wanted: Mode | null = null;
let waiting = false;

/**
 * Draw `mode` on the page. A move already running (a transition, an animation with an end) finishes in the
 * mode it began in, up to SETTLE_MAX_MS, and the next move starts in the new one, so nothing jumps. Changes
 * that arrive meanwhile collapse into the last.
 */
export function applyFidelity(
  mode: Mode,
  doc: Document = document,
  moves: () => Promise<unknown>[] = () => runningMoves(doc),
): Promise<void> {
  const root = doc.documentElement;
  const fxOf = (m: Mode) => (m === 'performance' ? 'lite' : 'full');
  const write = (m: Mode) => {
    if (root.dataset.fid !== m) root.dataset.fid = m;
    if (root.dataset.fx !== fxOf(m)) root.dataset.fx = fxOf(m);
  };
  wanted = mode;
  if (!waiting && root.dataset.fid === mode && root.dataset.fx === fxOf(mode)) {
    wanted = null;
    return Promise.resolve();
  }
  if (waiting) return Promise.resolve();
  const running = moves();
  if (!running.length) {
    write(mode);
    wanted = null;
    return Promise.resolve();
  }
  waiting = true;
  return Promise.race([Promise.allSettled(running), new Promise((r) => setTimeout(r, SETTLE_MAX_MS))]).then(
    () => {
      waiting = false;
      if (wanted) write(wanted);
      wanted = null;
    },
  );
}

/** The mode a document is drawn in, for code that is handed a document (the light cycle, the gallery). */
export function modeOn(root: HTMLElement = document.documentElement): Mode {
  if (root.dataset.fx === 'lite' || root.dataset.fid === 'performance') return 'performance';
  return root.dataset.fid === 'beautiful' ? 'beautiful' : 'balanced';
}
