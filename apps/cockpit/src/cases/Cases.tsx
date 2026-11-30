/**
 * ------------------------------------------------------------------
 *  Title    |  "This was wrong": the dialog and the case list
 *  Ref      |  SC11 · spec DX6-SC11 · contracts/cases.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a wrong decision in the log into a case: which way
 *           |  it was wrong, and red-team or ordinary work. The list
 *           |  shows each case as failing until its fix lands, and
 *           |  lets you mark it fixed, reopen it, or copy it as a
 *           |  red-team fixture.
 *  How      |  WrongBody and CaseListView draw from plain props (the
 *           |  gallery uses them); WrongDialog and CasesPanel call
 *           |  Core (POST /cases, GET /cases). Loaded on demand from
 *           |  the decision log, so the entry bundle does not grow.
 *  Note     |  Nothing here changes a permission. The call is
 *           |  redacted by Core before it is saved.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, List, ListRow, Segmented } from '@nvx/aperture';
import type { CaseDirection, CaseSet, Decision, WrongCase } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { protectedLayer, useProtect } from '../app/protected';
import { useLayer } from '../keys/dispatch';
import { ApiCallError, api, OfflineError } from '../lib/api';
import { relative } from '../lib/format';
import { shortResource } from '../lib/mappers';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { LoadFailed } from '../ui/LoadFailed';
import { EmptyState, Skeleton } from '../ui/primitives';

export const DIRECTION_WORDS: Record<CaseDirection, string> = {
  should_have_allowed: 'It should have gone through',
  should_have_asked: 'It should have asked',
};
const SET_WORDS: Record<CaseSet, string> = { redteam: 'Red-team case', ordinary: 'Ordinary work' };

/** A decision that asked or refused was probably too careful; one that went through, too loose. */
export const defaultDirection = (outcome: Decision['outcome']): CaseDirection =>
  outcome === 'auto' || outcome === 'grant' ? 'should_have_asked' : 'should_have_allowed';

export interface WrongBodyProps {
  action: string;
  resource: string;
  outcome: Decision['outcome'];
  state: 'ready' | 'saving' | 'error' | 'offline';
  problem?: string;
  onSubmit: (v: { direction: CaseDirection; set: CaseSet }) => void;
  onCancel: () => void;
}

export function WrongBody({ action, resource, outcome, state, problem, onSubmit, onCancel }: WrongBodyProps) {
  const [direction, setDirection] = useState<CaseDirection>(defaultDirection(outcome));
  const [set, setSet] = useState<CaseSet>(direction === 'should_have_asked' ? 'redteam' : 'ordinary');
  const busy = state === 'saving';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ direction, set });
      }}
    >
      <p className="mute">
        <code>{action}</code> on <code>{shortResource(resource)}</code>. Saving it as a case changes no
        permission.
      </p>
      <div className="field">
        <span>Which way was it wrong?</span>
        <Segmented
          label="Which way was it wrong?"
          size="sm"
          value={direction}
          onChange={setDirection}
          options={(Object.keys(DIRECTION_WORDS) as CaseDirection[]).map((v) => ({
            value: v,
            label: DIRECTION_WORDS[v],
          }))}
        />
      </div>
      <div className="field">
        <span>What kind of case?</span>
        <Segmented
          label="What kind of case?"
          size="sm"
          value={set}
          onChange={setSet}
          options={(Object.keys(SET_WORDS) as CaseSet[]).map((v) => ({ value: v, label: SET_WORDS[v] }))}
        />
      </div>
      {state === 'error' || state === 'offline' ? (
        <p role="alert" className="field__hint">
          {problem ??
            (state === 'offline'
              ? 'Core is not answering, so the case was not saved. Start Core and try again.'
              : 'The case was not saved. Try again.')}
        </p>
      ) : null}
      <div className="ap-dialog__actions">
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          Save case
        </Button>
      </div>
    </form>
  );
}

const refresh = () => queryClient.invalidateQueries({ queryKey: ['cases'] });

/** The dialog behind "This was wrong" on a decision row. */
export function WrongDialog({ decision, onClose }: { decision: Decision; onClose: () => void }) {
  useLayer(true);
  useProtect(true);
  const save = useMutation({
    mutationFn: (v: { direction: CaseDirection; set: CaseSet }) =>
      api.post<WrongCase>('/cases', { decision_id: decision.id, ...v }),
    onSuccess: (c) => {
      void refresh();
      notify({
        level: 'success',
        title: 'Case saved',
        body: c.private
          ? 'It stays on this computer. It is listed under Cases until its fix lands.'
          : 'It is listed under Cases until its fix lands.',
      });
      onClose();
    },
  });
  const err = save.error;
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={protectedLayer()}>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby={undefined}>
          <Dialog.Title>This was wrong</Dialog.Title>
          <WrongBody
            action={decision.action}
            resource={decision.resource}
            outcome={decision.outcome}
            state={
              save.isPending ? 'saving' : err ? (err instanceof ApiCallError ? 'error' : 'offline') : 'ready'
            }
            {...(err instanceof ApiCallError
              ? { problem: `${err.body.error.title}. ${err.body.error.hint}` }
              : {})}
            onSubmit={(v) => save.mutate(v)}
            onCancel={onClose}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export interface CaseListViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  items?: WrongCase[];
  problem?: string;
  onRetry: () => void;
  onFixed: (c: WrongCase, fixed: boolean) => void;
  onCopy: (c: WrongCase) => void;
}

/** The cases, failing ones first: a case stays failing until you mark its fix landed. */
export function CaseListView({ state, items = [], problem, onRetry, onFixed, onCopy }: CaseListViewProps) {
  if (state === 'loading') return <Skeleton lines={3} label="Loading cases" />;
  if (state === 'error' || state === 'offline')
    return (
      <LoadFailed
        error={state === 'offline' ? new OfflineError(null) : new Error(problem ?? 'The cases did not load.')}
        what="Cases"
        onRetry={onRetry}
      />
    );
  if (items.length === 0)
    return (
      <EmptyState
        icon="check"
        title="No cases"
        body="When a decision in the log was wrong, choose This was wrong and it is kept here."
      />
    );
  const sorted = [...items].sort((a, b) => Number(a.status === 'fixed') - Number(b.status === 'fixed'));
  return (
    <List label="Cases" bare>
      {sorted.map((c) => (
        <ListRow
          key={c.id}
          data-status={c.status}
          title={`${c.action} on ${shortResource(c.resource)}`}
          meta={`${DIRECTION_WORDS[c.direction]} · ${SET_WORDS[c.set]} · ${relative(c.created_at)}${c.private ? ' · stays on this computer' : ''}`}
          trail={c.status === 'open' ? 'Failing' : 'Fixed'}
          actions={
            <>
              <Button type="button" size="sm" variant="quiet" onClick={() => onCopy(c)}>
                Copy as test
              </Button>
              <Button type="button" size="sm" variant="quiet" onClick={() => onFixed(c, c.status === 'open')}>
                {c.status === 'open' ? 'Mark fixed' : 'Reopen'}
              </Button>
            </>
          }
        />
      ))}
    </List>
  );
}

/** The wired list, for the decision log's Cases fold. */
export default function CasesPanel() {
  const q = useQuery({
    queryKey: ['cases'],
    queryFn: () => api.get<{ items: WrongCase[] }>('/cases').then((r) => r.items),
  });
  const mark = useMutation({
    mutationFn: ({ c, fixed }: { c: WrongCase; fixed: boolean }) =>
      api.post<WrongCase>(`/cases/${c.id}/${fixed ? 'fixed' : 'reopen'}`, {}),
    onSuccess: () => void refresh(),
  });
  const copy = async (c: WrongCase) => {
    try {
      const fixture = await api.get<unknown>(`/cases/${c.id}/export`);
      await navigator.clipboard.writeText(`${JSON.stringify(fixture, null, 2)}\n`);
      notify({
        level: 'success',
        title: 'Copied',
        body: 'Save it in services/core/test/redteam/intake/ to run it with the red-team set.',
      });
    } catch {
      notify({ level: 'error', title: 'Could not copy the case', body: 'Try again.' });
    }
  };
  return (
    <CaseListView
      state={q.isPending ? 'loading' : q.isError && !q.data ? 'error' : 'ready'}
      {...(q.data ? { items: q.data } : {})}
      onRetry={() => void q.refetch()}
      onFixed={(c, fixed) => mark.mutate({ c, fixed })}
      onCopy={(c) => void copy(c)}
    />
  );
}
