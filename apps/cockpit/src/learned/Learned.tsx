/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › What NVX Ancile has learned
 *  Ref      |  IL1a · settings registry models.learned · contracts/
 *           |  learned.ts · DESIGN.md §11.7 · docs/models.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the signal layer's records per model and per
 *           |  decision model: how each has done, how sure that is,
 *           |  where each number came from, and Reset per model.
 *  How      |  LearnedView draws everything from plain data (the
 *           |  gallery draws it with fixtures); Learned fetches GET
 *           |  /signals and resets with POST /signals/reset, after a
 *           |  confirm that says what is lost. The panel is its own
 *           |  chunk (settings/panels/learned.tsx), loaded when its
 *           |  section opens.
 *  Note     |  Quiet by default (QU1): a record shows its name, the
 *           |  task in words and one state line; the counts behind
 *           |  it are in "Where this comes from". Counts only: no
 *           |  record holds anything anyone wrote. Times are 12-hour.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { SignalKind, SignalRecord, SignalSubjectKind, SignalsView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { usePrivateOpen } from '../settings/privateOpen';
import { notify } from '../state/notify';
import { type ConfirmCopy, ConfirmDialog } from '../ui/Confirm';
import { Skeleton } from '../ui/primitives';
import '../styles/learned.css';

const KEY = ['signals'] as const;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

/** Each signal in words, and which producer counts it. */
export const SIGNAL_WORDS: Record<SignalKind, { label: string; from: string }> = {
  passed_check: { label: 'Passed a fact check', from: 'fact checks of its answers' },
  failed_check: { label: 'Failed a fact check', from: 'fact checks of its answers' },
  corrected: { label: 'Corrected', from: 'questions you edited after its answer' },
  regenerated: { label: 'Asked again', from: 'answers you regenerated' },
  thumbed_down: { label: 'Marked down', from: 'answers you marked down' },
  kept: { label: 'Kept', from: 'answers you said worked well' },
  latency: { label: 'Time per call', from: 'every finished call' },
  cost: { label: 'Cost per call', from: 'every finished call' },
  pick_held_up: { label: 'Pick held up', from: 'picks nobody routed or asked again' },
  pick_overturned: { label: 'Pick overturned', from: 'routing you asked again or redid' },
  cited: { label: 'Cited', from: 'answers that cited it' },
  contradicted: { label: 'Contradicted', from: 'checks that found it wrong' },
  tool_ok: { label: 'Worked', from: 'tool results' },
  tool_failed: { label: 'Failed', from: 'tool results' },
  override: { label: 'You chose it', from: 'times you picked it over routing' },
  // RF1a: the efficiency layer's notes (counted, never for or against a rate).
  stuck: { label: 'Went round in circles', from: 'the stuck check' },
  spared: { label: 'Checked and spared', from: 'the stuck check' },
  tokens_saved: { label: 'Tokens saved', from: 'tools left out of new threads' },
};

const KIND_TITLE: Partial<Record<SignalSubjectKind, string>> = {
  model: 'Models',
  decision_model: 'Helper models',
  tool: 'Tools',
  connector: 'Connected tool servers',
};

/** The one line under a record: where it stands, in words. */
export function stateLine(r: SignalRecord, minSample: number): string {
  const n = Math.round(r.sample);
  if (r.reset && r.state === 'no_evidence')
    return r.reset.reason === 'drift'
      ? `Started again on ${when(r.reset.at)}: the model changed under the same name.`
      : `Reset on ${when(r.reset.at)}. Nothing counted since.`;
  if (r.state === 'no_evidence') return 'Nothing counted yet. Its tier and price decide for now.';
  const rate = r.rate === null ? '' : `${Math.round(r.rate * 100)}% held up`;
  if (r.state === 'learning')
    return `Learning: ${n} of ${minSample} outcomes. ${rate}, not used for routing yet.`;
  return `${rate} over ${n} outcomes. Used for routing within its tier.`;
}

function Counts({ r }: { r: SignalRecord }) {
  const entries = (Object.entries(r.counts) as [SignalKind, number][]).filter(
    ([k, v]) => v > 0 && k !== 'latency' && k !== 'cost',
  );
  return (
    <details className="learned__more">
      <summary>Where this comes from</summary>
      <ul>
        {entries.map(([k, v]) => (
          <li key={k}>
            {SIGNAL_WORDS[k].label}: {Math.round(v * 10) / 10}, from {SIGNAL_WORDS[k].from}.
          </li>
        ))}
        {r.latency_ms !== null ? (
          <li>About {(r.latency_ms / 1000).toFixed(1)} s a call, from every finished call.</li>
        ) : null}
        {r.cost_usd !== null ? (
          <li>
            About {r.cost_usd < 0.01 ? 'under $0.01' : `$${r.cost_usd.toFixed(2)}`} a call, from every
            finished call.
          </li>
        ) : null}
        <li>Older counts fade: each halves every 30 days. A day adds at most a few of each.</li>
        {r.last_at ? <li>Last counted {when(r.last_at)}.</li> : null}
      </ul>
    </details>
  );
}

function RecordRow({
  r,
  minSample,
  onReset,
}: {
  r: SignalRecord;
  minSample: number;
  onReset?: ((r: SignalRecord) => void) | undefined;
}) {
  const pct = r.rate === null ? 0 : Math.round(r.rate * 100);
  return (
    <li className="learned__row" data-state={r.state}>
      <div className="learned__words">
        <span className="learned__name">{r.name}</span>
        <span className="learned__task">{r.task_words}</span>
        <p className="learned__line">{stateLine(r, minSample)}</p>
        {r.state !== 'no_evidence' ? (
          <span className="learned__meter" aria-hidden="true">
            <span style={{ inlineSize: `${pct}%` }} />
          </span>
        ) : null}
      </div>
      {onReset && r.state !== 'no_evidence' ? (
        <Button type="button" size="sm" onClick={() => onReset(r)}>
          Reset
        </Button>
      ) : null}
      {r.state !== 'no_evidence' ? <Counts r={r} /> : null}
    </li>
  );
}

export interface LearnedViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  view?: SignalsView;
  /** A private notebook is open: say whose records it reads and keeps. */
  privateOpen?: boolean;
  onReset?: (r: SignalRecord) => void;
  onRetry?: () => void;
  error?: unknown;
}

const TITLE = 'What NVX Ancile has learned';
const LEDE =
  'Counts only, never what was written: checks passed, answers asked again, picks that held up, time and cost. Within a tier, the model with the better record goes first once it has enough outcomes.';

export function LearnedView(p: LearnedViewProps) {
  if (p.state === 'loading')
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          <Skeleton lines={4} label="Loading what has been learned" />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.view)
    return (
      <Block title={TITLE}>
        <div className="setting" data-stack>
          {p.state === 'offline' ? (
            <div role="alert">
              <p className="setting__label">Core is not answering</p>
              <p className="setting__desc">
                The records show again when NVX Ancile is back. Nothing is lost.
              </p>
            </div>
          ) : (
            // Its own words, not LoadFailed: that card's actions do not fit a 320 px column (gallery).
            <div role="alert" className="learned__failed">
              <p className="setting__label">The records could not be read</p>
              <p className="setting__desc">Check that NVX Ancile is running, then try again.</p>
              {p.onRetry ? (
                <Button type="button" variant="quiet" size="sm" onClick={p.onRetry}>
                  Try again
                </Button>
              ) : null}
            </div>
          )}
        </div>
      </Block>
    );
  const v = p.view;
  // Settings shows the records shared across notebooks; a private notebook's own are counted there only.
  const shared = v.records.filter((r) => r.scope === 'global');
  const kinds = (['model', 'decision_model', 'tool', 'connector'] as const).filter((k) =>
    shared.some((r) => r.subject_kind === k),
  );
  return (
    <div className="learned">
      <Block title={TITLE} lede={LEDE}>
        {p.privateOpen ? (
          <p className="setting__desc">
            {v.private_shared
              ? 'This notebook is private, and what is learned here also counts in your other notebooks.'
              : 'This notebook is private: what is learned here stays here. Settings › Privacy and permissions › Private notebooks can share it.'}
          </p>
        ) : null}
        {shared.length === 0 ? (
          <div className="setting" data-stack>
            <p className="setting__desc">
              Nothing learned yet. Records start with the first answers, checks and tool calls.
            </p>
          </div>
        ) : (
          kinds.map((k) => (
            <section key={k} className="learned__group" aria-label={KIND_TITLE[k]}>
              <h4 className="learned__kind">{KIND_TITLE[k]}</h4>
              <ul className="learned__list">
                {shared
                  .filter((r) => r.subject_kind === k)
                  .map((r) => (
                    <RecordRow
                      key={`${r.subject}|${r.task}`}
                      r={r}
                      minSample={v.min_sample}
                      onReset={k === 'model' || k === 'decision_model' ? p.onReset : undefined}
                    />
                  ))}
              </ul>
            </section>
          ))
        )}
      </Block>
    </div>
  );
}

/** Settings › Models › What NVX Ancile has learned. */
export function Learned() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<SignalsView>('/signals'), staleTime: 30_000 });
  const [asking, setAsking] = useState<SignalRecord | null>(null);
  const privateOpen = usePrivateOpen((s) => s.open);
  const reset = useMutation({
    mutationFn: (r: SignalRecord) =>
      api.post<{ cleared: number; at: string }>('/signals/reset', {
        subject_kind: r.subject_kind,
        subject: r.subject,
      }),
    onSuccess: (_x, r) => {
      void queryClient.invalidateQueries({ queryKey: KEY });
      notify({
        level: 'info',
        title: `${r.name} starts again`,
        body: 'Its tier and price decide until it has a new record.',
      });
    },
    onError: () =>
      notify({
        level: 'error',
        title: 'Not reset',
        body: 'Check that NVX Ancile is running, then try again.',
      }),
  });
  const copy: ConfirmCopy | null = asking
    ? {
        title: `Reset what NVX Ancile learned about ${asking.name}?`,
        body: 'Every count for it, on every kind of task, is cleared. Routing goes by its tier and price until it builds a new record. This cannot be undone.',
        action: 'Reset record',
        keep: 'Keep it',
      }
    : null;
  return (
    <>
      <LearnedView
        state={q.isPending ? 'loading' : q.data ? 'ready' : 'error'}
        {...(q.data && { view: q.data })}
        error={q.error}
        privateOpen={privateOpen}
        onRetry={() => q.refetch()}
        onReset={(r) => setAsking(r)}
      />
      <ConfirmDialog
        copy={copy}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking) reset.mutate(asking);
          setAsking(null);
        }}
      />
    </>
  );
}
