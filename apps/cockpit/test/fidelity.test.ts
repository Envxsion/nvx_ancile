/**
 * ------------------------------------------------------------------
 *  Title    |  Fidelity: the pick, the migration, the boot and a change
 *  Ref      |  FG1 · runtime/fidelity.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Auto picks the right mode for the machine it is on,
 *           |  the old Effects words fold into the three modes, the
 *           |  first paint wears the mode before any script of ours,
 *           |  and a mode changed mid-animation never jumps.
 *  How      |  Fake machines (facts and a fake page environment),
 *           |  the real boot script run on a stand-in page, and a
 *           |  fake list of running moves.
 * ------------------------------------------------------------------
 */
import { BOOT_SCRIPT, FIDELITY_KEY } from '@nvx/aperture';
import { Preferences } from '@nvx/contracts/prefs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyFidelity,
  caption,
  type Env,
  type Facts,
  MODE_DETAIL,
  MODES,
  modeOn,
  pickMode,
  rememberFidelity,
  resolveMode,
  SETTLE_MAX_MS,
  startFidelity,
  stepDown,
  useFidelity,
} from '../src/runtime';

const FAST: Facts = {
  gpus: ['NVIDIA GeForce RTX 4070'],
  renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)',
  memoryGb: 8,
  cores: 16,
  refreshHz: 144,
  dpr: 1,
  battery: null,
  reducedTransparency: false,
  reducedMotion: false,
  remote: false,
  compositing: true,
};
const LAPTOP: Facts = {
  ...FAST,
  gpus: ['Intel(R) UHD Graphics'],
  renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)',
  cores: 8,
  refreshHz: 60,
  battery: { charging: true, level: 0.8 },
};
const WEAK: Facts = { ...LAPTOP, memoryGb: 2, cores: 2 };

describe('the pick, from what the machine says', () => {
  it('a fast desktop is Beautiful, and Balanced on battery', () => {
    expect(pickMode(FAST)).toMatchObject({ plugged: 'beautiful', battery: 'balanced' });
  });

  it('a laptop with built-in graphics is Balanced', () => {
    expect(pickMode(LAPTOP)).toMatchObject({ plugged: 'balanced', battery: 'balanced' });
  });

  it('a weak laptop is Performance', () => {
    expect(pickMode(WEAK).plugged).toBe('performance');
  });

  it('a low battery that is not charging drops to Performance', () => {
    const p = pickMode({ ...FAST, battery: { charging: false, level: 0.15 } });
    expect(p).toMatchObject({ plugged: 'beautiful', battery: 'performance' });
  });

  it('a remote desktop starts in Performance, however strong the machine', () => {
    expect(pickMode({ ...FAST, remote: true }).plugged).toBe('performance');
  });

  it('a web view without graphics compositing starts in Performance', () => {
    expect(pickMode({ ...FAST, compositing: false }).plugged).toBe('performance');
  });

  it('a software renderer starts in Performance', () => {
    expect(pickMode({ ...FAST, renderer: 'Google SwiftShader' }).plugged).toBe('performance');
  });

  it('Reduced transparency or Reduced motion keeps Auto from frosted glass and drift', () => {
    expect(pickMode({ ...FAST, reducedTransparency: true }).plugged).toBe('balanced');
    expect(pickMode({ ...FAST, reducedMotion: true }).plugged).toBe('balanced');
  });

  it('with no GPU named, plenty of memory and cores is Beautiful and a middling machine Balanced', () => {
    const none = { ...FAST, gpus: [], renderer: undefined, refreshHz: 60 };
    expect(pickMode(none).plugged).toBe('beautiful');
    expect(pickMode({ ...none, cores: 4 }).plugged).toBe('balanced');
  });

  it('a graphics card the list does not know, on a machine with room to spare, is Beautiful; built-in graphics are not', () => {
    const apu = {
      ...FAST,
      gpus: [],
      renderer: 'ANGLE (AMD, AMD Radeon(TM) 8060S Graphics Direct3D11)',
      refreshHz: 60,
    };
    expect(pickMode(apu).plugged).toBe('beautiful');
    expect(pickMode({ ...apu, renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)' }).plugged).toBe(
      'balanced',
    );
  });

  it('Auto keeps one caption for the live row', () => {
    expect(caption(pickMode(FAST))).toBe('Auto uses Beautiful on this computer and Balanced on battery.');
    expect(caption(pickMode(WEAK))).toBe('Auto uses Performance on this computer.');
  });

  it('a fixed choice stands, Auto eases down but never below Performance', () => {
    expect(resolveMode('beautiful', 'performance', 2)).toBe('beautiful');
    expect(resolveMode('auto', 'beautiful', 1)).toBe('balanced');
    expect(resolveMode('auto', 'beautiful', 2)).toBe('performance');
    expect(stepDown('balanced', 5)).toBe('performance');
  });

  it('says what each mode keeps and drops', () => {
    for (const m of MODES) expect(MODE_DETAIL[m].length).toBeGreaterThan(20);
  });
});

/** A page whose display, battery and graphics the test moves by hand. */
function fakeEnv(start: Facts) {
  const now = { ...start, display: '1920x1080' };
  const watchers: (() => void)[] = [];
  const env: Env = {
    hardware: () => ({ gpus: now.gpus, remote: now.remote, compositing: now.compositing }),
    renderer: () => now.renderer,
    memoryGb: () => now.memoryGb,
    cores: () => now.cores,
    dpr: () => now.dpr,
    refreshHz: async () => now.refreshHz,
    battery: async () =>
      now.battery
        ? {
            charging: now.battery.charging,
            level: now.battery.level,
            watch: (fn: () => void) => {
              watchers.push(fn);
              return () => undefined;
            },
          }
        : null,
    query: (q) => (q === 'transparency' ? now.reducedTransparency : now.reducedMotion),
    display: () => now.display,
  };
  return { env, now, watchers };
}

describe('reading the machine, and again when it changes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => vi.useRealTimers());

  it('publishes the pick for this machine', async () => {
    const m = fakeEnv(FAST);
    const stop = startFidelity(m.env);
    await vi.advanceTimersByTimeAsync(10);
    expect(useFidelity.getState().auto).toBe('beautiful');
    stop();
  });

  it('a window moved to a display on another graphics card picks again, once it has settled', async () => {
    const m = fakeEnv(LAPTOP);
    const stop = startFidelity(m.env, 300);
    await vi.advanceTimersByTimeAsync(10);
    expect(useFidelity.getState().auto).toBe('balanced');
    // Dragged to the external display, which the discrete card drives.
    m.now.display = '3840x2160';
    m.now.renderer = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)';
    m.now.gpus = ['Intel(R) UHD Graphics', 'NVIDIA GeForce RTX 4070'];
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(100);
    expect(useFidelity.getState().auto).toBe('balanced'); // still moving: nothing yet
    await vi.advanceTimersByTimeAsync(400);
    expect(useFidelity.getState().auto).toBe('beautiful');
    // And back.
    m.now.display = '1920x1080';
    m.now.renderer = LAPTOP.renderer;
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(400);
    expect(useFidelity.getState().auto).toBe('balanced');
    stop();
  });

  it('unplugging moves Auto to the battery mode', async () => {
    const m = fakeEnv({ ...FAST, battery: { charging: true, level: 0.9 } });
    const stop = startFidelity(m.env);
    await vi.advanceTimersByTimeAsync(10);
    expect(useFidelity.getState().auto).toBe('beautiful');
    m.now.battery = { charging: false, level: 0.9 };
    for (const fn of m.watchers) fn();
    await vi.advanceTimersByTimeAsync(10);
    expect(useFidelity.getState().auto).toBe('balanced');
    expect(useFidelity.getState().onBattery).toBe(true);
    stop();
  });
});

describe('the old Effects words fold into the three modes', () => {
  const parse = (performance: unknown) =>
    Preferences.parse({ advanced: { performance } }).advanced.performance;
  it('lite is Performance, full is Beautiful, auto stays Auto', () => {
    expect(parse('lite')).toBe('performance');
    expect(parse('full')).toBe('beautiful');
    expect(parse('auto')).toBe('auto');
  });
  it('a stored preferences file from before parses without a hole', () => {
    const old = { advanced: { performance: 'lite', css: '', developer: false } };
    expect(Preferences.parse(old).advanced.performance).toBe('performance');
  });
});

describe('the boot script picks before first paint', () => {
  function boot(
    store: Record<string, string>,
    nav: { deviceMemory?: number; hardwareConcurrency?: number } = {},
  ) {
    const attrs: Record<string, string> = {};
    const root = { dataset: attrs, style: { setProperty: () => undefined } };
    new Function('document', 'localStorage', 'matchMedia', 'Date', 'navigator', BOOT_SCRIPT)(
      { documentElement: root, createElement: () => ({}), head: { appendChild: () => undefined } },
      { getItem: (k: string) => store[k] ?? null },
      () => ({ matches: false }),
      Date,
      nav,
    );
    return attrs;
  }
  const stored = (fid: string) => ({ [FIDELITY_KEY]: JSON.stringify({ v: 1, fid }) });

  it('wears the remembered mode, whatever it was', () => {
    expect(boot(stored('beautiful')).fid).toBe('beautiful');
    expect(boot(stored('performance')).fid).toBe('performance');
    expect(boot(stored('performance')).fx).toBe('lite');
    expect(boot(stored('balanced')).fx).toBe('full');
  });

  it('with nothing remembered, probes what the browser says: weak is Performance, the rest Balanced', () => {
    expect(boot({}, { deviceMemory: 2, hardwareConcurrency: 8 }).fid).toBe('performance');
    expect(boot({}, { deviceMemory: 8, hardwareConcurrency: 2 }).fid).toBe('performance');
    expect(boot({}, { deviceMemory: 8, hardwareConcurrency: 8 }).fid).toBe('balanced');
    expect(boot({}, {}).fid).toBe('balanced');
  });

  it('ignores a remembered value it does not know', () => {
    expect(boot({ [FIDELITY_KEY]: JSON.stringify({ v: 1, fid: 'ultra' }) }, {}).fid).toBe('balanced');
    expect(boot({ [FIDELITY_KEY]: 'not json' }, {}).fid).toBe('balanced');
  });

  it('what the runtime remembers is what the boot script reads', () => {
    rememberFidelity('beautiful');
    const raw = localStorage.getItem(FIDELITY_KEY);
    expect(boot({ [FIDELITY_KEY]: raw as string }).fid).toBe('beautiful');
    localStorage.removeItem(FIDELITY_KEY);
  });
});

describe('a mode changed mid-animation finishes the move in the mode it began in', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.dataset.fid = 'beautiful';
    document.documentElement.dataset.fx = 'full';
  });
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.fid;
    delete document.documentElement.dataset.fx;
  });

  it('changes at once when nothing is moving', async () => {
    await applyFidelity('balanced', document, () => []);
    expect(modeOn()).toBe('balanced');
  });

  it('waits for the move to end, then the new mode takes over', async () => {
    let end: () => void = () => undefined;
    const move = new Promise<void>((r) => {
      end = r;
    });
    const done = applyFidelity('performance', document, () => [move]);
    await vi.advanceTimersByTimeAsync(100);
    expect(document.documentElement.dataset.fid).toBe('beautiful');
    end();
    await done;
    expect(document.documentElement.dataset.fid).toBe('performance');
    expect(document.documentElement.dataset.fx).toBe('lite');
  });

  it('never waits longer than a moment for a move that will not end', async () => {
    const done = applyFidelity('performance', document, () => [new Promise(() => undefined)]);
    await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS + 10);
    await done;
    expect(document.documentElement.dataset.fid).toBe('performance');
  });

  it('changes that arrive meanwhile collapse into the last', async () => {
    let end: () => void = () => undefined;
    const move = new Promise<void>((r) => {
      end = r;
    });
    const first = applyFidelity('performance', document, () => [move]);
    void applyFidelity('balanced', document, () => [move]);
    end();
    await first;
    expect(document.documentElement.dataset.fid).toBe('balanced');
  });
});
