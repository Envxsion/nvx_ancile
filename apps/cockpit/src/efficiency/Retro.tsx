/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › Spend and limits › What I'd change
 *  Ref      |  RF1c · settings registry models.retro · contracts/
 *           |  retro.ts · spec RF1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The week's suggestions from your own answers. Each one
 *           |  shows its evidence and what it would do, and has
 *           |  Accept and Not now; an applied one has Undo; one that
 *           |  turned out worse says it was rolled back.
 *  How      |  RetroView draws everything from plain data (the
 *           |  gallery draws it with fixtures); Retro fetches
 *           |  GET /efficiency/retro and posts one action at a time
 *           |  to POST /efficiency/retro.
 *  Note     |  Quiet by default (QU1): the evidence line is the
 *           |  reason each suggestion is shown, so it stays visible;
 *           |  the lede is one line. Advice-only suggestions have no
 *           |  Accept. No violet: Aperture's Button carries the
 *           |  primary action. Own chunk (settings/panels/retro.tsx).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { RetroAction, RetroView as RetroData, RetroProposal } from '@nvx/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiCallError, api } from '../lib/api';
import { Block } from '../routes/settings/rows';
import { Skeleton } from '../ui/primitives';
import '../styles/retro.css';

export interface RetroViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  data?: RetroData;
  /** The words of a refusal from Core, shown under the list. */
  problem?: string;
  busy?: boolean;
  onAct?: (a: RetroAction) => void;
  onRetry?: () => void;
}

const money = (n: number) => `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`;

function Card({
  p,
  busy,
  onAct,
}: {
  p: RetroProposal;
  busy?: boolean | undefined;
  onAct: (a: RetroAction) => void;
}) {
  return (
    <li className="retro__item" data-state={p.state}>
      <span className="retro__title">{p.title}</span>
      <span className="setting__desc">{p.evidence.line}</span>
      {p.state === 'proposed' && p.ask ? (
        <span className="retro__chip" data-text="meta">
          Needs your yes
        </span>
      ) : null}
      {p.state === 'proposed' && !p.can_apply ? (
        <span className="setting__desc">
          This one is advice: change it yourself in Settings or Flows, as there is no switch for it yet.
        </span>
      ) : null}
      {p.state === 'applied' ? (
        <span className="retro__chip" data-text="meta">
          Applied
          {p.evidence.saves_usd_week
            ? `, to save up to about ${money(p.evidence.saves_usd_week)} a week`
            : ''}
        </span>
      ) : null}
      {p.state === 'rolled_back' ? (
        <span className="setting__desc" role="status">
          Rolled back. {p.rolled_back_because} It will not be suggested again.
        </span>
      ) : null}
      <span className="retro__actions">
        {p.state === 'proposed' && p.can_apply ? (
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => onAct({ action: 'accept', id: p.id })}
          >
            Accept
          </Button>
        ) : null}
        {p.state === 'proposed' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => onAct({ action: 'dismiss', id: p.id })}
          >
            Not now
          </Button>
        ) : null}
        {p.state === 'applied' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => onAct({ action: 'undo', id: p.id })}
          >
            Undo
          </Button>
        ) : null}
      </span>
    </li>
  );
}

export function RetroView(p: RetroViewProps) {
  if (p.state === 'loading')
    return (
      <Block title="What I’d change">
        <div className="setting" data-stack>
          <Skeleton />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.data)
    return (
      <Block title="What I’d change">
        <div className="setting" data-stack>
          <p className="setting__desc" role="alert">
            {p.state === 'offline'
              ? "NVX Ancile's Core did not answer, so the suggestions cannot be shown. Start it, then try again."
              : 'The suggestions could not be loaded. Try again.'}
          </p>
          <Button type="button" size="sm" onClick={p.onRetry}>
            Try again
          </Button>
        </div>
      </Block>
    );
  const d = p.data;
  const act = (a: RetroAction) => p.onAct?.(a);
  const capped = d.passes_this_week >= d.passes_per_week;
  return (
    <Block
      title="What I’d change"
      lede="Once a week, a few suggestions from your own answers. Nothing changes until you accept it."
    >
      <div className="setting retro__row" data-stack>
        {d.proposals.length === 0 ? (
          <p className="setting__desc">
            Nothing to suggest yet. NVX Ancile needs about 10 answers for each model before it says anything.
          </p>
        ) : (
          <ul className="retro__list" aria-label="Suggestions">
            {d.proposals.map((x) => (
              <Card key={x.id} p={x} busy={p.busy} onAct={act} />
            ))}
          </ul>
        )}
        {d.remembered ? (
          <p className="setting__desc">
            {d.remembered}{' '}
            {d.remembered === 1 ? 'change that turned out worse is' : 'changes that turned out worse are'}{' '}
            remembered and will not be suggested again.
          </p>
        ) : null}
        <div className="retro__foot">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={p.busy || capped || !d.enabled}
            onClick={() => act({ action: 'run' })}
          >
            Look back now
          </Button>
          <span className="setting__desc">
            {!d.enabled
              ? 'Switched off in Settings.'
              : capped
                ? 'This week’s look back has run.'
                : 'It has not run this week.'}
          </span>
        </div>
        {p.problem ? (
          <p className="setting__desc" role="alert">
            {p.problem}
          </p>
        ) : null}
      </div>
    </Block>
  );
}

/** Settings › Models › Spend and limits › What I'd change. */
export function Retro() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ['efficiency', 'retro'],
    queryFn: () => api.get<RetroData>('/efficiency/retro'),
    staleTime: 30_000,
  });
  const m = useMutation({
    mutationFn: (a: RetroAction) => api.post<RetroData>('/efficiency/retro', a),
    onSuccess: (data) => client.setQueryData(['efficiency', 'retro'], data),
  });
  const offline = q.isError && /fetch|network|offline|reach/i.test(String((q.error as Error)?.message ?? ''));
  const problem =
    m.error instanceof ApiCallError ? `${m.error.body.error.title}. ${m.error.body.error.hint}` : undefined;
  return (
    <RetroView
      state={q.isPending ? 'loading' : q.data ? 'ready' : offline ? 'offline' : 'error'}
      {...(q.data && { data: m.data ?? q.data })}
      {...(problem && { problem })}
      busy={m.isPending}
      onAct={(a) => m.mutate(a)}
      onRetry={() => q.refetch()}
    />
  );
}
