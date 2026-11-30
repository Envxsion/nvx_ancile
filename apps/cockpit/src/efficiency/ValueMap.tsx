/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › Spend and limits › Value by model
 *  Ref      |  RF1a · settings registry models.valueMap · contracts/
 *           |  valueMap.ts · docs/models.md (How NVX Ancile saves
 *           |  effort)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The value map: one dot per model and effort level from
 *           |  your own answers, time per task across, cost per task
 *           |  up, and a ring for how often its answers were kept.
 *  How      |  ValueMapView draws everything from plain data (the
 *           |  gallery draws it with fixtures); ValueMap fetches GET
 *           |  /efficiency/value-map. Both axes are logarithmic: a
 *           |  free answer sits on the floor. Each dot's figures are
 *           |  on hover ("Opus 5.5, low: 80 s, $0.55, kept 9 of 10")
 *           |  and read out to a screen reader; "Every dot as text"
 *           |  lists the same words for touch and keyboard.
 *  Note     |  Quiet by default (QU1): the axes' names and one legend
 *           |  line are always shown, the figures on hover. No violet:
 *           |  a dot is neither focus nor live state. The panel is its
 *           |  own chunk (settings/panels/valueMap.tsx).
 * ------------------------------------------------------------------
 */

import { Button, Segmented } from '@nvx/aperture';
import type { TaskLength, ValueDot, ValueMap as ValueMapData } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { Block } from '../routes/settings/rows';
import { Skeleton } from '../ui/primitives';
import '../styles/valueMap.css';

const TITLE = 'Value by model';
const LEDE =
  'From your own answers: time per task across, cost per task up, as billed. The ring shows how often answers were kept.';

const LENGTH_WORDS: Record<TaskLength, string> = { short: 'Short tasks', medium: 'Medium', long: 'Long' };

/** "80 s", "4.2 s", "3 min". */
export function timeWords(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 120) return `${Math.round(s)} s`;
  return `${Math.round(s / 60)} min`;
}

/** "$0.55", "$0.0012", "free". */
export function costWords(usd: number): string {
  if (usd === 0) return 'free';
  if (usd < 0.01) return `$${usd.toFixed(4).replace(/0+$/, '')}`;
  return `$${usd.toFixed(2)}`;
}

/** The hover words: "Opus 5.5, low: 80 s, $0.55, kept 9 of 10". */
export function dotWords(d: ValueDot): string {
  return `${d.name}${d.effort ? `, ${d.effort}` : ''}: ${timeWords(d.ms)}, ${costWords(d.cost_usd)}, kept ${d.kept} of ${d.tasks}`;
}

/** Where a value sits along a log axis, 0 to 1. Zero (free) sits at 0. */
function logPlace(v: number, lo: number, hi: number): number {
  if (v <= 0) return 0;
  const a = Math.log10(Math.max(v, lo));
  const b = Math.log10(lo);
  const c = Math.log10(hi);
  return c - b < 1e-9 ? 0.5 : Math.min(1, Math.max(0, (a - b) / (c - b)));
}

function domain(values: number[]): [number, number] {
  const pos = values.filter((v) => v > 0);
  if (!pos.length) return [1, 10];
  const lo = Math.min(...pos);
  const hi = Math.max(...pos);
  return lo === hi ? [lo / 3, hi * 3] : [lo / 1.5, hi * 1.5];
}

const RING = 2 * Math.PI * 8;

/** One dot: a core (hollow under the minimum), a hairline track and an ink ring for the kept share. */
function Dot({ d, x, y }: { d: ValueDot; x: number; y: number }) {
  const kept = d.tasks ? d.kept / d.tasks : 0;
  return (
    // transform-box: view-box (valueMap.css) puts the dot at a share of the plot, whatever its size.
    <g
      className="vmap__dot"
      data-hollow={d.hollow || undefined}
      style={{ transform: `translate(${x * 100}%, ${(1 - y) * 100}%)` }}
    >
      <title>{dotWords(d)}</title>
      <g className="vmap__mark">
        <circle className="vmap__hit" r="11" />
        <circle className="vmap__track" r="8" />
        <circle
          className="vmap__ring"
          r="8"
          strokeDasharray={`${(kept * RING).toFixed(2)} ${RING.toFixed(2)}`}
          transform="rotate(-90)"
        />
        <circle className="vmap__core" r="4" />
      </g>
    </g>
  );
}

export interface ValueMapViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  map?: ValueMapData;
  onLength?: (l: TaskLength) => void;
  onRetry?: () => void;
}

export function ValueMapView(p: ValueMapViewProps) {
  if (p.state === 'loading')
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          <Skeleton lines={4} label="Loading the value map" />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.map)
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          <div role="alert">
            {p.state === 'offline' ? (
              <>
                <p className="setting__label">Core is not answering</p>
                <p className="setting__desc">The map shows again when NVX Ancile is back. Nothing is lost.</p>
              </>
            ) : (
              <>
                <p className="setting__label">The value map could not be read</p>
                <p className="setting__desc">Check that NVX Ancile is running, then try again.</p>
                {p.onRetry ? (
                  <Button type="button" size="sm" onClick={p.onRetry}>
                    Try again
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </Block>
    );
  const m = p.map;
  if (!m.dots.length)
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          <p className="setting__desc">
            No answers to compare yet. A dot appears for each model and effort once it has answered here.
          </p>
        </div>
      </Block>
    );
  const [tLo, tHi] = domain(m.dots.map((d) => d.ms));
  const [cLo, cHi] = domain(m.dots.map((d) => d.cost_usd));
  const anyFree = m.dots.some((d) => d.cost_usd === 0);
  const models = new Set(m.dots.map((d) => d.model_id));
  const hollow = m.dots.some((d) => d.hollow);
  return (
    <div className="vmap-panel">
      <Block title={TITLE} lede={LEDE}>
        {/* A row of the block, so a settings search keeps it (kit.css data-rows). */}
        <div className="setting vmap__row" data-stack>
          {m.lengths.length > 1 ? (
            <div className="vmap__lengths">
              <Segmented<TaskLength>
                label="Task length"
                size="sm"
                value={m.length}
                options={m.lengths.map((l) => ({ value: l.length, label: LENGTH_WORDS[l.length] }))}
                onChange={(l) => p.onLength?.(l)}
              />
            </div>
          ) : null}
          <figure className="vmap" aria-label={`Value map, ${LENGTH_WORDS[m.length].toLowerCase()}`}>
            <p className="vmap__axis">Cost per task</p>
            <div className="vmap__plot">
              <span className="vmap__tick vmap__tick--hi" data-text="meta">
                {costWords(cHi)}
              </span>
              <span className="vmap__tick vmap__tick--lo" data-text="meta">
                {anyFree ? 'free' : costWords(cLo)}
              </span>
              <div className="vmap__field">
                {/* One drawing: two models that cost and take about the same share a place, as dots do. */}
                <svg
                  className="vmap__svg"
                  role="img"
                  aria-label={`${m.dots.length} ${m.dots.length === 1 ? 'dot' : 'dots'}; every dot is listed as text below.`}
                >
                  {m.dots.map((d) => (
                    <Dot
                      key={`${d.model_id}|${d.effort ?? ''}`}
                      d={d}
                      x={logPlace(d.ms, tLo, tHi)}
                      y={logPlace(d.cost_usd, cLo, cHi)}
                    />
                  ))}
                </svg>
              </div>
            </div>
            <div className="vmap__xrow">
              <span data-text="meta">{timeWords(tLo)}</span>
              <span className="vmap__axis">Time per task</span>
              <span data-text="meta">{timeWords(tHi)}</span>
            </div>
            <figcaption className="setting__desc">
              {hollow
                ? `Hollow dots have fewer than ${m.min_tasks} tasks, so nothing is suggested from them yet.`
                : `Every dot has at least ${m.min_tasks} tasks.`}{' '}
              {`Last ${m.days} days.`}
            </figcaption>
          </figure>
          {models.size === 1 ? (
            <p className="setting__desc">
              Only one model has answered here. Use another for a while to compare.
            </p>
          ) : null}
          {m.private_only ? (
            <p className="setting__desc">
              Counted on this computer only: every task here is from a private notebook.
            </p>
          ) : null}
          <details className="vmap__text">
            <summary>Every dot as text</summary>
            <ul>
              {m.dots.map((d) => (
                <li key={`${d.model_id}|${d.effort ?? ''}`}>
                  {dotWords(d)}
                  {d.hollow ? ' (too few to judge)' : ''}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </Block>
    </div>
  );
}

/** Settings › Models › Spend and limits › Value by model. */
export function ValueMap() {
  const [length, setLength] = useState<TaskLength | null>(null);
  const q = useQuery({
    queryKey: ['efficiency', 'value-map', length],
    queryFn: () =>
      api.get<ValueMapData>(`/efficiency/value-map${length ? `?length=${encodeURIComponent(length)}` : ''}`),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
  const offline = q.isError && /fetch|network|offline|reach/i.test(String((q.error as Error)?.message ?? ''));
  return (
    <ValueMapView
      state={q.isPending ? 'loading' : q.data ? 'ready' : offline ? 'offline' : 'error'}
      {...(q.data && { map: q.data })}
      onLength={setLength}
      onRetry={() => q.refetch()}
    />
  );
}
