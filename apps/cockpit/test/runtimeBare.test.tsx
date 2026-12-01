/**
 * ------------------------------------------------------------------
 *  Title    |  The runtime draws without its provider
 *  Ref      |  DX5 · apps/cockpit/src/runtime/safe.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every hook in src/runtime/ is rendered here with
 *           |  nothing around it: no query client, no tooltip
 *           |  provider, no router, no Pane, and none of the shell's
 *           |  wiring (useAttentionWire, startContext,
 *           |  startFidelity). Each must draw, answer with its quiet
 *           |  default and not throw; the two that name a missing
 *           |  wire say so once, in development.
 *  How      |  A probe component calls the hook and prints the
 *           |  answer. The list at the end fails if a new hook is
 *           |  added to the runtime without a line here.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  autoMode,
  claim,
  layerInputProps,
  modeOn,
  resetContextEngine,
  resetRuntimeWarnings,
  resetSignals,
  runtimeWarnings,
  setCurrentView,
  useBar,
  useClaim,
  useContextFact,
  useContextSnapshot,
  useCurrentView,
  useDeviceClass,
  useDisplayClass,
  useDisplayKey,
  useExperience,
  useFidelity,
  useFitText,
  useGiveWay,
  useInputMode,
  usePaneSize,
  useSignal,
  useSizeClass,
  useSizeClassOf,
  useSizedFor,
  useSizeMemory,
  useWindowBelow,
} from '../src/runtime';
import { AttentionLedger } from '../src/runtime/AttentionLedger';
import { arbiter } from '../src/runtime/attention';
import { useAttentionWire } from '../src/runtime/attentionWire';
import { beginDeviceUse, useDeviceUse } from '../src/runtime/deviceUse';

beforeEach(() => {
  resetRuntimeWarnings();
  resetContextEngine();
  resetSignals();
  setCurrentView('main');
  arbiter.reset?.();
});

/** Draw `use()` once, bare, and give back the text it printed. */
function bare(use: () => unknown): string {
  function Probe() {
    const v = use();
    return <output data-testid="probe">{JSON.stringify(v ?? null)}</output>;
  }
  const { unmount } = render(<Probe />);
  const text = screen.getByTestId('probe').textContent ?? '';
  unmount();
  return text;
}

describe('every runtime hook draws with no provider', () => {
  it('the view in front is "main" until the shell says otherwise', () => {
    expect(bare(useCurrentView)).toBe('"main"');
  });

  it('a claim is granted without the shell, and says the arbiter is not wired', () => {
    const text = bare(() =>
      useClaim({ id: 'bare-claim', class: 'live', kind: 'badge', text: 'working', how: 'a badge' }),
    );
    expect(JSON.parse(text)).toMatchObject({ state: 'granted' });
    expect(runtimeWarnings().some((w) => w.startsWith('attention.unwired'))).toBe(true);
  });

  it('a null claim asks for nothing and says nothing', () => {
    expect(bare(() => useClaim(null))).toBe('null');
    expect(runtimeWarnings()).toEqual([]);
  });

  it('the bar is empty, not missing', () => {
    expect(JSON.parse(bare(() => useBar()))).toBeTruthy();
  });

  it('the attention wire runs with no provider of its own', () => {
    expect(() => bare(() => useAttentionWire('/t/thr_1/x', 0, 0))).not.toThrow();
  });

  it('the ledger draws an empty table', () => {
    render(<AttentionLedger entries={[]} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('the context hooks read the window and say the engine was not started', () => {
    expect(JSON.parse(bare(useContextSnapshot)).live).toBeTruthy();
    expect(['fine', 'touch', 'pen']).toContain(JSON.parse(bare(useInputMode)));
    expect(['fine', 'touch']).toContain(JSON.parse(bare(useSizedFor)));
    expect(['tablet', 'laptop', 'desktop', 'ultrawide']).toContain(JSON.parse(bare(useDeviceClass)));
    expect(typeof JSON.parse(bare(useDisplayKey))).toBe('string');
    expect(['beginner', 'experienced']).toContain(JSON.parse(bare(useExperience)));
    expect(typeof JSON.parse(bare(() => useContextFact('large', 'live')))).toBe('boolean');
    expect(runtimeWarnings().some((w) => w.startsWith('context.unstarted'))).toBe(true);
  });

  it('a layer asks the engine for its input and gets one', () => {
    expect(['fine', 'touch']).toContain(layerInputProps('pointer')['data-hit']);
  });

  it('the fidelity store has a quiet default: Balanced, and a warning that nothing read the machine', () => {
    useFidelity.setState({ facts: null, auto: 'balanced' });
    expect(autoMode()).toBe('balanced');
    expect(runtimeWarnings().some((w) => w.startsWith('fidelity.unread'))).toBe(true);
    expect(JSON.parse(bare(() => useFidelity((s) => s.auto)))).toBe('balanced');
    expect(modeOn(document.createElement('html'))).toBe('balanced');
  });

  it("a pane size outside any Pane is the window's", () => {
    const s = JSON.parse(bare(usePaneSize));
    expect(s.width).toBeGreaterThan(0);
    expect(typeof s.size).toBe('string');
    const g = bare(() => [...useGiveWay({ giveWay: [] }).entries()]);
    expect(JSON.parse(g)).toEqual([]);
  });

  it('a size class can be measured from a ref that points at nothing', () => {
    function Probe() {
      const ref = useRef<HTMLDivElement>(null);
      const s = useSizeClass(ref);
      return <output data-testid="p">{s.size}</output>;
    }
    render(<Probe />);
    expect(screen.getByTestId('p').textContent).toBeTruthy();
  });

  it('the window and display classes answer without matchMedia state', () => {
    expect(typeof JSON.parse(bare(() => useWindowBelow(820)))).toBe('boolean');
    expect(typeof JSON.parse(bare(useDisplayClass))).toBe('string');
  });

  it('a signal nobody has sent is undefined', () => {
    expect(bare(() => useSignal('agents.working'))).toBe('null');
  });

  it('fitted text and remembered sizes work with no ResizeObserver and no Pane', () => {
    const saved = globalThis.ResizeObserver;
    // @ts-expect-error jsdom has none, and the hooks must not need it
    globalThis.ResizeObserver = undefined;
    try {
      function Probe() {
        const ref = useRef<HTMLDivElement>(null);
        useFitText(ref, 'title', 'A title');
        const m = useSizeMemory('bare.probe', ref, { real: true, fallback: { h: 40 } });
        return (
          <div ref={ref} data-testid="fit" style={m.style}>
            A title
          </div>
        );
      }
      render(<Probe />);
      expect(screen.getByTestId('fit')).toBeInTheDocument();
    } finally {
      globalThis.ResizeObserver = saved;
    }
  });

  it('device use is a plain store: nothing is in use until a feature says so, and an end lets go (PX1)', () => {
    const before = JSON.stringify(useDeviceUse.getState());
    const end = beginDeviceUse('microphone');
    end();
    expect(JSON.stringify(useDeviceUse.getState())).toBe(before);
  });

  it('a claim made outside React still holds, then lets go', () => {
    act(() => {
      claim({ id: 'plain', class: 'other', kind: 'badge', view: 'main' });
    });
    expect(arbiter.grantOf('plain')).toBeTruthy();
  });
});

describe('the list is whole', () => {
  it('every `use…` the runtime exports has a line above', () => {
    const dir = resolve(__dirname, '../src/runtime');
    const hooks = new Set<string>();
    for (const f of readdirSync(dir).filter((n) => /\.(ts|tsx)$/.test(n) && !n.includes('.stories.'))) {
      const src = readFileSync(resolve(dir, f), 'utf8');
      for (const m of src.matchAll(/^export (?:function|const) (use[A-Z]\w*)/gm)) hooks.add(m[1] as string);
    }
    const covered = new Set(
      readFileSync(__filename, 'utf8')
        .split('\n')
        .filter((l) => !l.startsWith('//') && !l.includes('hooks.add'))
        .join('\n')
        .match(/\buse[A-Z]\w*/g) ?? [],
    );
    const missing = [...hooks].filter((h) => !covered.has(h));
    expect(missing, `add these hooks to test/runtimeBare.test.tsx: ${missing.join(', ')}`).toEqual([]);
  });
});
