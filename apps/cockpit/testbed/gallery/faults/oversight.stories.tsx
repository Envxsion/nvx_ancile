/**
 * ------------------------------------------------------------------
 *  Title    |  Fault stories: the standing oversight list
 *  Ref      |  DX5 · docs/testing.md (States gallery, DX5)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  A broken component and a clean twin for each rule DX5
 *           |  adds: text cut off with no way to read it, an action
 *           |  that shows only on hover, an inner scroll area that
 *           |  chains, the wrong cursor, copy in the wrong voice, a
 *           |  layout that jumps between loading and loaded, and a
 *           |  theme change that plays a transition.
 *  How      |  Same shape as faults.stories.tsx: `expect.rules` says
 *           |  what a state must be reported under, and a state with
 *           |  none must be clean. The shift and theme-flash faults
 *           |  compare two states or two worlds, so they are checked by
 *           |  tests/gallery/specs/checklist.spec.ts.
 * ------------------------------------------------------------------
 */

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

const story = (id: string, title: string, states: Record<string, StateEntry>, meta?: Story['meta']): Story =>
  defineStories({
    id,
    title,
    minTile: [240, 80],
    maturity: 'draft',
    ...(meta ? { meta } : {}),
    states: { ...standard(), ...states } as never,
  });

/** A ring every button here has, so a fault story reports its own rule and not the focus rule. */
const RING = `.o-ok:focus-visible{outline:2px solid var(--fg);outline-offset:2px}`;
const BTN = { minWidth: 40, minHeight: 40, cursor: 'pointer' } as const;

const LINES = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a list that scrolls`);

export default [
  story('faults.truncated', 'Fault: truncated text with no way to read it', {
    broken: {
      render: () => (
        <div
          style={{
            width: 140,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          A long title that is cut with an ellipsis and nothing else
        </div>
      ),
      expect: { rules: ['truncated'] },
    },
    titled: {
      render: () => {
        const full = 'A long title that is cut with an ellipsis and a title';
        return (
          <div
            title={full}
            style={{ width: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {full}
          </div>
        );
      },
    },
  }),

  story('faults.hover-only', 'Fault: an action that shows only on hover', {
    broken: {
      render: () => (
        <div className="o-row" style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 40 }}>
          <style>
            {`${RING}
.o-row .o-act{opacity:0}
.o-row:hover .o-act{opacity:1}`}
          </style>
          <span>A row with an action</span>
          <button type="button" className="o-act o-ok" style={BTN}>
            Delete
          </button>
        </div>
      ),
      expect: { rules: ['hover-only'] },
    },
    reachable: {
      render: () => (
        <div className="o-row" style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 40 }}>
          <style>
            {`${RING}
.o-row .o-act{opacity:0}
.o-row:hover .o-act,.o-row:focus-within .o-act{opacity:1}`}
          </style>
          <span>A row with an action</span>
          <button type="button" className="o-act o-ok" style={BTN}>
            Delete
          </button>
        </div>
      ),
    },
  }),

  story('faults.scroll-chain', 'Fault: a scroll area that chains', {
    broken: {
      render: () => (
        <section
          aria-label="A list"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area is reached by keyboard
          tabIndex={0}
          className="o-ok"
          style={{ height: 64, overflowY: 'auto' }}
        >
          <style>{RING}</style>
          {LINES.map((l) => (
            <p key={l} style={{ margin: 0 }}>
              {l}
            </p>
          ))}
        </section>
      ),
      expect: { rules: ['scroll-chain'] },
    },
    contained: {
      render: () => (
        <section
          aria-label="A list"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area is reached by keyboard
          tabIndex={0}
          className="o-ok"
          style={{ height: 64, overflowY: 'auto', overscrollBehavior: 'contain' }}
        >
          <style>{RING}</style>
          {LINES.map((l) => (
            <p key={l} style={{ margin: 0 }}>
              {l}
            </p>
          ))}
        </section>
      ),
    },
  }),

  story('faults.cursor', 'Fault: the wrong cursor', {
    broken: {
      render: () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <style>{RING}</style>
          <button type="button" className="o-ok" style={{ ...BTN, cursor: 'default' }}>
            Open
          </button>
          <button type="button" className="o-ok" disabled style={{ ...BTN, cursor: 'pointer' }}>
            Wait
          </button>
        </div>
      ),
      expect: { rules: ['cursor'] },
    },
    right: {
      render: () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <style>{RING}</style>
          <button type="button" className="o-ok" style={BTN}>
            Open
          </button>
          <button type="button" className="o-ok" disabled style={{ ...BTN, cursor: 'not-allowed' }}>
            Wait
          </button>
        </div>
      ),
    },
  }),

  story('faults.voice', 'Fault: copy in the wrong voice', {
    broken: {
      render: () => (
        <div style={{ display: 'grid', gap: 8 }}>
          <style>{RING}</style>
          <p style={{ margin: 0 }}>{`Nothing here yet ${String.fromCharCode(0x2014)} add a source`}</p>
          <button type="button" className="o-ok" style={BTN}>
            Submit
          </button>
          <p style={{ margin: 0 }}>
            {/* biome-ignore lint/a11y/noAmbiguousAnchorText: the wrong voice is the fault this story plants */}
            <a href="/settings" className="o-ok">
              Click here
            </a>{' '}
            for the settings
          </p>
        </div>
      ),
      expect: { rules: ['voice'] },
    },
    'title-case': {
      render: () => <p style={{ margin: 0 }}>Start New Thread Now</p>,
      expect: { rules: ['voice-case'] },
    },
    plain: {
      render: () => (
        <div style={{ display: 'grid', gap: 8 }}>
          <style>{RING}</style>
          <p style={{ margin: 0 }}>Nothing here yet. Add a source.</p>
          <button type="button" className="o-ok" style={BTN}>
            Send message
          </button>
          <p style={{ margin: 0 }}>
            <a href="/settings" className="o-ok">
              Open settings
            </a>{' '}
            to change this
          </p>
        </div>
      ),
    },
  }),

  // The next two are measured across two states or two worlds (checklist.spec.ts), not by one cell.
  story(
    'faults.shift',
    'Fault: the layout jumps when loading ends',
    {
      loading: { render: () => <div style={{ height: 40, background: 'var(--chalk)' }} /> },
      loaded: { render: () => <div style={{ height: 160, background: 'var(--chalk)' }}>Loaded</div> },
    },
    { loaded: 'loaded' },
  ),

  story(
    'faults.shift-clean',
    'Clean: loading holds the loaded size',
    {
      loading: { render: () => <div style={{ height: 160, background: 'var(--chalk)' }} /> },
      loaded: { render: () => <div style={{ height: 160, background: 'var(--chalk)' }}>Loaded</div> },
    },
    { loaded: 'loaded' },
  ),

  // Drawn between two real panes by the neighbours self-test (checklist.spec.ts), and in a tile by the generic one.
  story(
    'faults.neighbours',
    'Fault: wider than its pane',
    {
      broken: {
        render: () => (
          <div style={{ width: 700, height: 24, background: 'var(--chalk)' }}>Wider than its pane</div>
        ),
        expect: { rules: ['spill'] },
      },
      fits: {
        render: () => <div style={{ height: 24, background: 'var(--chalk)' }}>Fits its pane</div>,
      },
    },
    { pane: true },
  ),

  story('faults.theme-flash', 'Fault: a transition plays on a theme change', {
    broken: {
      render: () => (
        <div
          style={{
            height: 40,
            background: 'var(--chalk)',
            color: 'var(--fg)',
            transition: 'background-color 400ms linear, color 400ms linear',
          }}
        >
          Fades between worlds
        </div>
      ),
      expect: { rules: ['theme-flash'] },
    },
    instant: {
      render: () => (
        <div style={{ height: 40, background: 'var(--chalk)', color: 'var(--fg)' }}>Changes at once</div>
      ),
    },
  }),
] satisfies Story[];
