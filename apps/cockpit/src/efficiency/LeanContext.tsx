/**
 * ------------------------------------------------------------------
 *  Title    |  A notebook's tools nobody uses (lean context)
 *  Ref      |  RF1a · contracts/leanContext.ts · scopes/ScopeEditor
 *           |  (the notebook's scope) · docs/models.md (How NVX
 *           |  Ancile saves effort)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show which tools this notebook leaves out of new
 *           |  threads, which wait for the notebook to rest, and which
 *           |  are proposed; and answer: leave them out, keep them,
 *           |  give them back, or undo the last change.
 *  How      |  LeanContextView draws everything from plain data (the
 *           |  gallery draws it with fixtures); LeanContextField reads
 *           |  GET /notebooks/:id/lean-context and answers with POST.
 *           |  It sits under the notebook's Tier in its scope, since
 *           |  the tier decides whether it applies or proposes.
 *  Note     |  Quiet by default (QU1): with nothing to say it says one
 *           |  muted line. Buttons are the existing .btn; no new look.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { LeanContextAction, LeanContextView as LeanData, LeanToolLine } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import '../styles/lean.css';

const key = (id: string) => ['efficiency', 'lean', id] as const;

const names = (l: LeanToolLine[]) => l.map((t) => t.name).join(', ');
const tokens = (l: LeanToolLine[]) => l.reduce((n, t) => n + t.tokens, 0);
const about = (n: number) => `about ${n.toLocaleString('en-GB')} tokens a request`;
const tools = (n: number) => `${n} ${n === 1 ? 'tool' : 'tools'}`;

export interface LeanContextViewProps {
  state: 'ready' | 'error';
  lean?: LeanData;
  busy?: boolean;
  onAct?: (a: LeanContextAction) => void;
  onRetry?: () => void;
}

export function LeanContextView(p: LeanContextViewProps) {
  if (p.state === 'error' || !p.lean)
    return (
      <fieldset className="scope-ed__group">
        <legend>Tools nobody uses</legend>
        <div role="alert">
          <span className="field__hint">
            This could not be read. Check that NVX Ancile is running, then try again.
          </span>{' '}
          {p.onRetry ? (
            <Button type="button" size="sm" onClick={p.onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      </fieldset>
    );
  const l = p.lean;
  const act = (a: LeanContextAction) => p.onAct?.(a);
  const nothing = !l.proposed.length && !l.pending.length && !l.left_out.length;
  return (
    <fieldset className="scope-ed__group lean" disabled={p.busy}>
      <legend>Tools nobody uses</legend>
      {nothing ? (
        <span className="field__hint">
          {l.tier === 'auto' && !l.private
            ? 'A tool that goes unused here is left out of new threads, after the notebook rests an hour.'
            : 'A tool that goes unused here is proposed for leaving out of new threads.'}
        </span>
      ) : null}
      {l.proposed.length ? (
        <div className="lean__part">
          <p className="lean__line">
            {`${tools(l.proposed.length)} went unused in many prompts here: ${names(l.proposed)}. Leaving ${l.proposed.length === 1 ? 'it' : 'them'} out of new threads saves ${about(tokens(l.proposed))}.`}
          </p>
          <div className="lean__acts">
            <Button type="button" size="sm" onClick={() => act({ action: 'accept' })}>
              Leave out of new threads
            </Button>
            <Button type="button" size="sm" onClick={() => act({ action: 'dismiss' })}>
              Keep {l.proposed.length === 1 ? 'it' : 'them'}
            </Button>
          </div>
        </div>
      ) : null}
      {l.pending.length ? (
        <div className="lean__part">
          <p className="lean__line">
            {`Left out of new threads once this notebook has rested an hour: ${names(l.pending)}.`}
          </p>
          <div className="lean__acts">
            <Button
              type="button"
              size="sm"
              onClick={() => act({ action: 'give_back', tools: l.pending.map((t) => t.name) })}
            >
              Give back
            </Button>
          </div>
        </div>
      ) : null}
      {l.left_out.length ? (
        <div className="lean__part">
          <p className="lean__line">
            {`New threads start without ${names(l.left_out)} (${about(l.saved_tokens)}). find_tools still finds ${l.left_out.length === 1 ? 'it' : 'them'}, and using one brings it back.`}
          </p>
          <div className="lean__acts">
            <Button
              type="button"
              size="sm"
              onClick={() => act({ action: 'give_back', tools: l.left_out.map((t) => t.name) })}
            >
              Give all back
            </Button>
            {l.can_undo ? (
              <Button type="button" size="sm" onClick={() => act({ action: 'undo' })}>
                Undo the last change
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {l.private && !nothing ? (
        <span className="field__hint">
          This notebook is private, so nothing here changes without your answer.
        </span>
      ) : null}
    </fieldset>
  );
}

const DONE: Record<LeanContextAction['action'], string> = {
  accept: 'New threads here will start without them, once the notebook rests an hour',
  dismiss: 'Kept: they are not proposed again',
  give_back: 'Given back: new threads carry them again',
  undo: 'The last change was undone',
};

const wellFormed = (d: unknown): d is LeanData => {
  const x = d as Partial<LeanData> | null;
  return !!x && Array.isArray(x.proposed) && Array.isArray(x.pending) && Array.isArray(x.left_out);
};

/** In the notebook's scope, under its Tier. */
export function LeanContextField({ notebookId }: { notebookId: string }) {
  const q = useQuery({
    queryKey: key(notebookId),
    queryFn: () => api.get<LeanData>(`/notebooks/${encodeURIComponent(notebookId)}/lean-context`),
    staleTime: 30_000,
  });
  const m = useMutation({
    mutationFn: (a: LeanContextAction) =>
      api.post<LeanData>(`/notebooks/${encodeURIComponent(notebookId)}/lean-context`, a),
    onSuccess: (data, a) => {
      queryClient.setQueryData(key(notebookId), data);
      notify({ level: 'success', title: DONE[a.action] });
    },
    onError: () =>
      notify({
        level: 'error',
        title: 'Nothing changed',
        body: 'Check that NVX Ancile is running, then try again.',
      }),
  });
  if (q.isPending) return null;
  // An answer of another shape (an older Core without this route) says nothing rather than break the editor.
  if (q.data && !wellFormed(q.data)) return null;
  return (
    <LeanContextView
      state={q.data ? 'ready' : 'error'}
      {...(q.data && { lean: q.data })}
      busy={m.isPending}
      onAct={(a) => m.mutate(a)}
      onRetry={() => q.refetch()}
    />
  );
}
