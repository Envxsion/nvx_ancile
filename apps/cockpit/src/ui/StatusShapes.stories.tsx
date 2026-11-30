/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: status as shape and colour
 *  Ref      |  AC1 · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything AC1 changes in one board: the five status
 *           |  dots, the meters near and over the line, the Usage
 *           |  chart with its legend and the code colours, with a line
 *           |  of body text so the readable font and the letter
 *           |  spacing have words to act on. The mark is not drawn
 *           |  here (its parts overlap on purpose, and the opt-out
 *           |  budget is 0): every story with the titlebar shows it
 *           |  in forced colours.
 *  How      |  `meta.variants` runs every state again in the two
 *           |  colour-vision choices and in the readable font with
 *           |  wider letter spacing, in both worlds (the variants
 *           |  spec). Forced colours already runs for every story.
 *           |  The checks that matter: nothing overflows when the
 *           |  letters spread, and the shapes stay distinct.
 * ------------------------------------------------------------------
 */

import type { UsageReport } from '@nvx/contracts';
import type { CSSProperties } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { Meter } from '../usage/Meter';
import { UsageChart } from '../usage/UsageView';
import { StatusDot } from './primitives';

const NA = 'A status board is paint on a surface: it makes no request, so it has no';

const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, minWidth: 0 };
const heading: CSSProperties = {
  margin: '12px 0 6px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};

const DAYS = [
  '2026-10-30',
  '2026-10-31',
  '2026-11-01',
  '2026-11-02',
  '2026-11-03',
  '2026-11-04',
  '2026-11-05',
];
const REPORT = {
  range: 'week',
  bucket: 'day',
  series: DAYS.map((start, i) => ({
    start,
    tokens: 1000 * (i + 2),
    by_engine: {
      gateway: 400 * (i + 1),
      claude_code: 300 * (i + 1),
      lab: 200 * (i + 1),
      other: 100 * (i + 1),
    },
  })),
} as unknown as UsageReport;

function Board() {
  return (
    <div className="st-panel" style={{ display: 'grid', gap: 4, minWidth: 0, overflowWrap: 'anywhere' }}>
      <p>Status is a shape as well as a colour, so it reads without telling red from green.</p>
      <h4 style={heading}>Health</h4>
      <div style={row}>
        {(['ok', 'degraded', 'down', 'restarting', 'idle'] as const).map((s) => (
          <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StatusDot status={s} label={s} />
            <span>{s}</span>
          </span>
        ))}
      </div>
      <h4 style={heading}>Meters: calm, near the line, at it</h4>
      <div style={row}>
        <Meter percent={40} tone="calm" label="Calm" size="large" />
        <Meter percent={85} tone="high" label="Near the line" size="large" />
        <Meter percent={99} tone="over" label="Over the line" size="large" />
      </div>
      <h4 style={heading}>Usage</h4>
      <UsageChart report={REPORT} />
      <div style={row}>
        {(['other', 'gateway', 'claude_code', 'lab'] as const).map((e) => (
          <span key={e} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className="u-break__swatch" data-engine={e} aria-hidden="true" />
            <span>{e.replace('_', ' ')}</span>
          </span>
        ))}
      </div>
      <h4 style={heading}>Code</h4>
      <pre className="code" style={{ margin: 0, overflowX: 'auto' }}>
        <code>
          <span className="tok-kw">const</span> <span className="tok-fn">greet</span> = (
          <span className="tok-type">User</span>) =&gt; <span className="tok-str">'hello'</span> +{' '}
          <span className="tok-num">42</span> <span className="tok-com">{'// comment'}</span>
        </code>
      </pre>
    </div>
  );
}

const state = () => ({ render: () => <Board /> });

export default defineStories({
  id: 'aperture.status-shapes',
  title: 'Status shapes and colour vision',
  minTile: [280, 640],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'none',
    variants: ['vision-red-green', 'vision-blue-yellow', 'readable'],
  },
  states: {
    loading: na(`${NA} loading state.`),
    empty: na(`${NA} empty state.`),
    error: na(`${NA} error state.`),
    partial: na(`${NA} partial state.`),
    cancelled: na(`${NA} cancelled state.`),
    offline: na(`${NA} offline state.`),
    private: na(`${NA} private state.`),
    noKey: na(`${NA} key to be missing.`),
    overBudget: na(`${NA} budget to go over.`),
    modelUnavailable: na(`${NA} model to be unavailable.`),

    rest: state(),
  },
});
