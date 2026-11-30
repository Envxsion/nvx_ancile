/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the prompt cache in Usage
 *  Ref      |  CA7 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the cache block in Spend and limits: no
 *           |  calls yet, a normal week, a week with many misses, a
 *           |  week where some providers report no cache figures, a
 *           |  week with no misses, a week where some requests began
 *           |  differently with nothing to explain it (CA6a), the
 *           |  skeleton and a failed load.
 *  How      |  CacheLedgerBody drawn from fixtures in a card the width
 *           |  of the tile; the hard data brings long notebook and
 *           |  model names and big numbers.
 * ------------------------------------------------------------------
 */

import { CACHE_MISS_REASONS, type CacheReport, type CacheTotals } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import '../styles/settings.css';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import { CacheLedgerBody } from './CacheView';

function totals(calls: number, hitRate: number, misses: number, unreported = 0): CacheTotals {
  const input = calls * 42_000;
  const reportedInput = (calls - unreported) * 42_000;
  const hit = Math.round(reportedInput * hitRate);
  const cold = input * 3e-6;
  const cost = cold - hit * 2.7e-6;
  return {
    calls,
    reported_calls: calls - unreported,
    input_tokens: input,
    reported_input_tokens: reportedInput,
    hit_tokens: hit,
    write_tokens: Math.round(input * 0.04),
    hit_rate: reportedInput ? hitRate : null,
    cost_usd: cost,
    cost_if_cold_usd: cold,
    saved_usd: cold - cost,
    misses,
  };
}

function report(
  c: StoryCtx,
  kind: 'empty' | 'normal' | 'misses' | 'unreported' | 'clean' | 'saver' | 'moved',
): CacheReport {
  const nb = (i: number) =>
    c.hard && i === 0 ? c.str.title : (['Pump manuals', 'Site visits', 'Board papers'][i % 3] as string);
  const md = (i: number) =>
    c.hard && i === 0
      ? `anthropic/${c.str.model}`
      : (['anthropic/claude-sonnet-5', 'deepseek/deepseek-v4-flash'][i % 2] as string);
  const empty = kind === 'empty';
  const rate = kind === 'misses' ? 0.31 : kind === 'clean' ? 0.94 : 0.82;
  const calls = empty ? 0 : c.hard ? 12_400 : 186;
  const misses =
    kind === 'misses' ? Math.round(calls * 0.6) : kind === 'clean' ? 0 : Math.round(calls * 0.08);
  const reasons =
    kind === 'misses'
      ? CACHE_MISS_REASONS.slice(0, 5).map((reason, i) => ({
          reason,
          calls: 40 - i * 7,
          cost_usd: 0.4 - i * 0.05,
        }))
      : kind === 'clean' || empty
        ? []
        : [
            { reason: 'expired' as const, calls: 9, cost_usd: 0.12 },
            { reason: 'cold' as const, calls: 4, cost_usd: 0.05 },
            { reason: 'model_switched' as const, calls: 2, cost_usd: 0.03 },
          ];
  return {
    range: 'week',
    tz: 'UTC',
    from: '2026-10-26T00:00:00.000Z',
    to: '2026-11-02T00:00:00.000Z',
    totals: {
      ...totals(calls, rate, misses, kind === 'unreported' ? Math.round(calls / 3) : 0),
      // TX1: tokens the Saver kept out; the hard data brings a long figure.
      ...(kind === 'saver' && { saver_saved_tokens: c.hard ? 482_913_207 : 1_284_000 }),
      // CA6a: requests whose start moved with nothing to explain it; the hard data brings a long figure.
      ...(kind === 'moved' && { prefix_breaks: c.hard ? 1_234_567 : 3 }),
    },
    by_notebook: empty
      ? []
      : [
          { ...totals(90, rate, 6), notebook_id: 'nb_1', title: nb(0) },
          { ...totals(60, rate - 0.1, 8), notebook_id: 'nb_2', title: nb(1) },
          { ...totals(30, rate + 0.05, 1), notebook_id: 'nb_3', title: null },
          { ...totals(6, rate, 0), notebook_id: null, title: null },
        ],
    by_model: empty
      ? []
      : [
          { ...totals(120, rate, 9), model_id: md(0) },
          { ...totals(66, rate - 0.2, 6), model_id: md(1) },
        ],
    top_reasons: reasons,
  };
}

// Drawn inside a settings panel, as Spend and limits draws it.
const card = (body: React.ReactNode) => (
  <div className="st-panel">
    <div className="u-card m-raised" style={{ width: '100%' }}>
      {body}
    </div>
  </div>
);

export default defineStories({
  id: 'usage.cache',
  title: 'Prompt cache in Usage',
  minTile: [320, 900],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: () => card(<Skeleton lines={4} label="Adding up the cache" />),
    empty: (c) => card(<CacheLedgerBody report={report(c, 'empty')} />),
    error: () =>
      card(
        <LoadFailed
          compact
          error={new Error('Core did not answer')}
          what="the cache figures"
          onRetry={() => undefined}
        />,
      ),
    partial: (c) => card(<CacheLedgerBody report={report(c, 'unreported')} />),
    cancelled: na('Reading the figures cannot be stopped part way; it is one short request.'),
    offline: na('Without Core the block shows the failed load (the error state) with Try again.'),
    private: na('A private notebook is listed by its title like any other; the ledger holds no content.'),
    noKey: na('A call that needs a key and has none never reaches the ledger.'),
    overBudget: na('Calls stopped by a spend cap make no row; the block reads the same.'),
    modelUnavailable: na('A model that cannot answer makes no row; its fallback is counted as a fallback.'),

    normalWeek: (c) => card(<CacheLedgerBody report={report(c, 'normal')} />),
    manyMisses: (c) => card(<CacheLedgerBody report={report(c, 'misses')} />),
    noMisses: (c) => card(<CacheLedgerBody report={report(c, 'clean')} />),
    // TX1: a week in which the Saver folded output and read files once.
    saverSaved: (c) => card(<CacheLedgerBody report={report(c, 'saver')} />),
    // CA6a: a week in which some requests began differently from the last one with nothing to explain it.
    startMoved: (c) => card(<CacheLedgerBody report={report(c, 'moved')} />),
  },
});
