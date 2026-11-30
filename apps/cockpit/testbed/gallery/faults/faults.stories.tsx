/**
 * ------------------------------------------------------------------
 *  Title    |  Fault stories
 *  Ref      |  LI1 · docs/testing.md (States gallery, Self-test)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  One deliberately broken component for each layout rule,
 *           |  a clean one, and a reasoned opt-out. tests/gallery's
 *           |  faults.spec.ts measures each and fails when the rule it
 *           |  is built to break is not reported, or when the clean
 *           |  one is. A check that cannot fail would pass for ever.
 *  How      |  Each `broken` state says in `expect.rules` what must be
 *           |  reported. Inline styles are the point here: these are
 *           |  not product components. Nothing else in the gallery
 *           |  runs them.
 * ------------------------------------------------------------------
 */

import type { CSSProperties } from 'react';
import { defineStories, na } from '../define';
import type { StateEntry, Story } from '../types';

const NA = 'A fault story has one purpose: to break one rule.';
const standard = (): Record<string, StateEntry> => ({
  loading: na(NA),
  empty: na(NA),
  error: na(NA),
  partial: na(NA),
  cancelled: na(NA),
  offline: na(NA),
  private: na(NA),
  noKey: na(NA),
  overBudget: na(NA),
  modelUnavailable: na(NA),
});

const story = (id: string, title: string, states: Record<string, StateEntry>): Story =>
  defineStories({
    id,
    title,
    minTile: [240, 80],
    maturity: 'draft',
    states: { ...standard(), ...states } as never,
  });

const bar: CSSProperties = { height: 20, background: 'var(--chalk)' };

/** The corner cut the material language uses on controls (DX3), written out: these stories are not product components. */
const CUT = 'polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)';

/** `n` small panels that each blur what is behind them. */
function Blurred({ n }: { n: number }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {Array.from({ length: n }, (_, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of identical panels
          key={i}
          style={{ width: 24, height: 24, backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
        />
      ))}
    </div>
  );
}

export default [
  story('faults.spill', 'Fault: spill', {
    broken: {
      render: () => <div style={{ ...bar, width: 300 }}>A box wider than its tile</div>,
      expect: { rules: ['spill'] },
    },
  }),

  story('faults.clip', 'Fault: clip', {
    broken: {
      render: () => (
        <div style={{ width: 100, overflow: 'hidden', whiteSpace: 'nowrap' }}>
          A line of text that is far too long for its box
        </div>
      ),
      expect: { rules: ['clip'] },
    },
  }),

  story('faults.overlap', 'Fault: overlap', {
    broken: {
      render: () => (
        <div style={{ position: 'relative', height: 40 }}>
          <span style={{ position: 'absolute', left: 0, top: 0 }}>First label</span>
          <span style={{ position: 'absolute', left: 24, top: 4 }}>Second label</span>
        </div>
      ),
      expect: { rules: ['overlap'] },
    },
  }),

  story('faults.hscroll', 'Fault: sideways scroll', {
    broken: {
      render: () => <div style={{ ...bar, width: 3000 }} />,
      stage: { width: 320, at: ['tl'] },
      expect: { rules: ['hscroll'] },
    },
  }),

  story('faults.onscreen', 'Fault: off screen', {
    broken: {
      render: () => (
        <div
          role="listbox"
          aria-label="A menu"
          style={{
            position: 'absolute',
            left: -80,
            top: 0,
            width: 200,
            height: 100,
            background: 'var(--lift-2)',
          }}
        >
          A menu that starts off the left edge
        </div>
      ),
      stage: { width: 320, at: ['tl'] },
      expect: { rules: ['onscreen'] },
    },
  }),

  story('faults.text-size', 'Fault: small text', {
    broken: {
      render: () => <p style={{ margin: 0, fontSize: 12 }}>Twelve pixel body text</p>,
      expect: { rules: ['text-size'] },
    },
  }),

  story('faults.focus', 'Fault: no focus ring', {
    broken: {
      render: () => (
        <button type="button" style={{ minWidth: 48, minHeight: 32, outline: 'none', boxShadow: 'none' }}>
          No ring
        </button>
      ),
      expect: { rules: ['focus'] },
    },
  }),

  story('faults.focus-clip', 'Fault: ring cut by the clip', {
    broken: {
      render: () => (
        <button
          type="button"
          style={{
            minWidth: 64,
            minHeight: 40,
            clipPath: CUT,
            outline: '2px solid var(--fg)',
            outlineOffset: 2,
          }}
        >
          Cut corners
        </button>
      ),
      expect: { rules: ['focus'] },
    },
  }),

  story('faults.backdrop', 'Fault: too much blur', {
    broken: {
      render: () => <Blurred n={7} />,
      expect: { rules: ['backdrop'] },
    },
    six: {
      render: () => <Blurred n={6} />,
    },
  }),

  story('faults.tap', 'Fault: small targets', {
    broken: {
      render: () => (
        <div style={{ display: 'flex', gap: 2 }}>
          {['one', 'two', 'three'].map((n) => (
            <button key={n} type="button" aria-label={n} style={{ width: 12, height: 12, padding: 0 }} />
          ))}
        </div>
      ),
      expect: { rules: ['tap'] },
    },
  }),

  story('faults.optout', 'Fault: opt-outs', {
    reasoned: {
      render: () => (
        <div style={{ position: 'relative', height: 40 }}>
          <span style={{ position: 'absolute', left: 0, top: 0 }}>Avatar</span>
          <span
            data-layout-ok="overlap the unread badge sits on the avatar corner by design"
            style={{ position: 'absolute', left: 24, top: 4 }}
          >
            3
          </span>
        </div>
      ),
      expect: { optedOut: true },
    },
    bare: {
      render: () => (
        <div style={{ position: 'relative', height: 40 }}>
          <span style={{ position: 'absolute', left: 0, top: 0 }}>Avatar</span>
          <span data-layout-ok="overlap" style={{ position: 'absolute', left: 24, top: 4 }}>
            3
          </span>
        </div>
      ),
      expect: { rules: ['optout', 'overlap'] },
    },
  }),

  story('faults.clean', 'Clean: nothing to report', {
    row: {
      render: () => (
        <div style={{ display: 'grid', gap: 8, padding: 8 }}>
          <style>
            {`.f-ok:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.f-cut{clip-path:polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)}
.f-cut:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--fg)}`}
          </style>
          <p style={{ margin: 0, fontSize: 14, overflowWrap: 'anywhere' }}>
            Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz wraps inside its tile.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="f-ok" style={{ minWidth: 40, minHeight: 40 }}>
              Start
            </button>
            <button type="button" className="f-ok" style={{ minWidth: 40, minHeight: 40 }}>
              Stop
            </button>
            <button type="button" className="f-cut" style={{ minWidth: 40, minHeight: 40 }}>
              Cut
            </button>
          </div>
        </div>
      ),
    },
  }),
] satisfies Story[];
