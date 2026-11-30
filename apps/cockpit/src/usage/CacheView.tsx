/**
 * ------------------------------------------------------------------
 *  Title    |  Models › Spend and limits › Prompt cache
 *  Ref      |  ROADMAP.md CA7 · docs/prompt-caching.md (The cache ledger)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the providers' caches read and saved, today, over
 *           |  7 days or 30, per notebook and per model, and the miss
 *           |  reasons that cost the most calls, each with one line on
 *           |  what causes it.
 *  How      |  useCacheReport (GET /usage/cache). CacheLedgerBody is
 *           |  pure, so the gallery draws every state from fixtures.
 *           |  Calls from providers that report no cache figures are
 *           |  counted but left out of the hit rate, and said so.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Segmented } from '@nvx/aperture';
import { CACHE_REASON_WORDS, type CacheReport, type CacheTotals, type UsageRange } from '@nvx/contracts';
import { useState } from 'react';
import '../styles/usage.css';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import { costWords, modelWords, shareWords, tokensWords, useCacheReport } from './api';

const RANGES: { value: UsageRange; label: string }[] = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
];

/** A saving, or what cache writes cost beyond what reads saved. */
export function savedWords(n: number): string {
  return n < 0 ? `${costWords(-n)} more` : costWords(n);
}

function Rows({ title, rows }: { title: string; rows: (CacheTotals & { key: string; label: string })[] }) {
  return (
    <section className="u-break" aria-label={title}>
      <h3 className="u-h3">{title}</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.key} className="u-break__row u-cache__row">
            <span className="u-break__label" title={r.label}>
              {r.label}
            </span>
            <span className="u-break__bar" aria-hidden="true">
              <span data-engine="gateway" style={{ transform: `scaleX(${r.hit_rate ?? 0})` }} />
            </span>
            <span className="u-break__num" data-num title="Read from cache">
              {shareWords(r.hit_rate)}
            </span>
            <span className="u-break__num u-quiet" data-num title="Saved by the cache">
              {savedWords(r.saved_usd)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CacheLedgerBody({ report }: { report: CacheReport }) {
  const t = report.totals;
  if (t.calls === 0)
    return (
      <p className="u-quiet u-empty-line">
        No model calls in this range yet. Once one answers, this shows how much came from the provider's
        cache, what that saved, and why calls missed.
      </p>
    );
  const unreported = t.calls - t.reported_calls;
  const notebooks = report.by_notebook.map((n) => ({
    ...n,
    key: n.notebook_id ?? 'none',
    label: n.notebook_id ? (n.title ?? 'A deleted notebook') : 'Outside a notebook',
  }));
  const models = report.by_model.map((m) => ({ ...m, key: m.model_id, label: modelWords(m.model_id) }));
  return (
    <div className="u-ancile u-cache">
      <dl className="u-totals">
        <div>
          <dt>From cache</dt>
          <dd data-num>{shareWords(t.hit_rate)}</dd>
          <dd className="u-quiet" data-num data-text="meta">
            {tokensWords(t.hit_tokens)} of {tokensWords(t.reported_input_tokens)} tokens read
          </dd>
        </div>
        <div>
          <dt>Saved</dt>
          <dd data-num>{savedWords(t.saved_usd)}</dd>
          <dd className="u-quiet" data-num data-text="meta">
            {costWords(t.cost_usd)} paid, {costWords(t.cost_if_cold_usd)} with no cache
          </dd>
        </div>
        {t.saver_saved_tokens ? (
          // TX1: shown only once the Saver has kept something out of a call, so it adds no words until it works.
          <div>
            <dt>Saver saved</dt>
            <dd data-num>{tokensWords(t.saver_saved_tokens)} tokens</dd>
            <dd className="u-quiet" data-num data-text="meta">
              folded output and files read once, as estimated
            </dd>
          </div>
        ) : null}
        {t.prefix_breaks ? (
          // CA6a: shown only when a request began differently from the last one with nothing to explain it
          // (no new model, no fresh start), so it adds no words until it matters.
          <div>
            <dt>Start changed</dt>
            <dd data-num>{t.prefix_breaks.toLocaleString('en-GB')}</dd>
            <dd className="u-quiet" data-num data-text="meta">
              {t.prefix_breaks === 1 ? 'request' : 'requests'} began differently from the last one, with
              nothing to explain it
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Missed</dt>
          <dd data-num>{t.misses.toLocaleString('en-GB')}</dd>
          <dd className="u-quiet" data-num data-text="meta">
            of {t.calls.toLocaleString('en-GB')} {t.calls === 1 ? 'call' : 'calls'}
          </dd>
        </div>
      </dl>
      {unreported > 0 ? (
        <p className="u-quiet u-empty-line" data-num>
          {`${unreported.toLocaleString('en-GB')} ${unreported === 1 ? 'call was' : 'calls were'} from providers that report no cache figures, so the hit rate leaves them out.`}
        </p>
      ) : null}
      <div className="u-breaks">
        <Rows title="By notebook" rows={notebooks} />
        <Rows title="By model" rows={models} />
        <section className="u-break" aria-label="Why calls missed">
          <h3 className="u-h3">Why calls missed</h3>
          {report.top_reasons.length ? (
            <ul className="u-cache__reasons">
              {report.top_reasons.map((r) => (
                <li key={r.reason}>
                  <span className="u-cache__reason">
                    <span>{CACHE_REASON_WORDS[r.reason].label}</span>
                    <span className="u-quiet" data-num>
                      {r.calls.toLocaleString('en-GB')} {r.calls === 1 ? 'call' : 'calls'}
                    </span>
                  </span>
                  <span className="u-quiet u-cache__cause">{CACHE_REASON_WORDS[r.reason].cause}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="u-quiet">No call missed in this range.</p>
          )}
        </section>
      </div>
    </div>
  );
}

/** The section in Spend and limits, with its own range. */
export function CacheSection() {
  const [range, setRange] = useState<UsageRange>('week');
  const q = useCacheReport(range);
  return (
    <section className="setting-block" aria-labelledby="u-cache-title">
      <header className="setting-block__head u-head-row">
        <div>
          <h2 id="u-cache-title">Prompt cache</h2>
          <p className="mute">What the providers' caches read and saved, and why calls missed.</p>
        </div>
        <div className="u-head-controls">
          <Segmented label="Cache range" value={range} options={RANGES} onChange={setRange} size="sm" />
        </div>
      </header>
      <div className="u-card m-raised">
        {q.data ? (
          <CacheLedgerBody report={q.data} />
        ) : q.isError ? (
          <LoadFailed compact error={q.error} what="the cache figures" onRetry={() => q.refetch()} />
        ) : (
          <Skeleton lines={4} label="Adding up the cache" />
        )}
      </div>
    </section>
  );
}
