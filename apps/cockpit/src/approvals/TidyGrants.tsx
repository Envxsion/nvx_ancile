/**
 * ------------------------------------------------------------------
 *  Title    |  Tidy unused permissions
 *  Ref      |  G3 (Free part; spec SB4) · DESIGN.md §5.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Saved permissions that nobody has used for 60 days
 *           |  fade in the list. One button removes them together,
 *           |  after saying which, and offers Undo.
 *  How      |  POST /grants/tidy with the ids shown; Core checks each
 *           |  is still unused and removes it through the same revoke
 *           |  as one at a time. Undo is POST /grants/tidy/undo, for
 *           |  the same ten minutes. The button appears only when
 *           |  something has faded.
 *  Note     |  A "never" rule, an expired permission and a floor are
 *           |  not offered: grantFade() keeps them. Only the Ancile
 *           |  window can do this (Core refuses anyone else).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import {
  GRANT_FADE_DAYS,
  type Grant,
  grantFade,
  type TidyGrantsResult,
  type UndoTidyResult,
} from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { type ConfirmCopy, ConfirmDialog } from '../ui/Confirm';

/** The saved permissions that have faded, oldest first. */
export function fadingGrants(
  items: readonly Grant[],
  now = Date.now(),
): { grant: Grant; idleDays: number }[] {
  return items
    .flatMap((grant) => {
      const f = grantFade(grant, now);
      return f.state === 'fading' ? [{ grant, idleDays: f.idle_days }] : [];
    })
    .sort((a, b) => b.idleDays - a.idleDays);
}

const refresh = () => queryClient.invalidateQueries({ queryKey: ['grants'] });

const failed = (e: unknown, what: string) =>
  notify({
    level: 'error',
    title: e instanceof ApiCallError ? e.body.error.title : `${what} failed`,
    body: e instanceof ApiCallError ? e.body.error.hint : 'Check that NVX Ancile is running, then try again.',
  });

/** Put the tidied permissions back. */
export async function undoTidy(ids: string[]): Promise<void> {
  try {
    const r = await api.post<UndoTidyResult>('/grants/tidy/undo', { ids });
    void refresh();
    notify({
      level: r.too_late.length ? 'warn' : 'success',
      title: r.too_late.length ? 'Some could not be put back' : 'Permissions put back',
      body: r.too_late.length
        ? `${r.restored.length} restored. ${r.too_late.length} were past the ten minutes, so the agent will ask again.`
        : 'The agent can do these without asking again.',
    });
  } catch (e) {
    failed(e, 'Undoing the tidy');
  }
}

export function TidyGrants({ fading }: { fading: { grant: Grant; idleDays: number }[] }) {
  const [confirm, setConfirm] = useState<ConfirmCopy | null>(null);
  const tidy = useMutation({
    mutationFn: () => api.post<TidyGrantsResult>('/grants/tidy', { ids: fading.map((f) => f.grant.id) }),
    onSuccess: (r) => {
      void refresh();
      if (!r.revoked.length) {
        notify({
          level: 'info',
          title: 'Nothing to tidy',
          body: 'Those permissions were used, changed or removed since the list was drawn.',
        });
        return;
      }
      notify({
        level: 'success',
        title:
          r.revoked.length === 1
            ? 'Removed 1 unused permission'
            : `Removed ${r.revoked.length} unused permissions`,
        body: 'The agent will ask again before any of them.',
        undo: () => void undoTidy(r.revoked),
      });
    },
    onError: (e) => failed(e, 'Tidying'),
  });
  if (!fading.length) return null;
  const n = fading.length;
  const shown = fading.slice(0, 5);
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={tidy.isPending}
        onClick={() =>
          setConfirm({
            title: n === 1 ? 'Remove this unused permission?' : `Remove ${n} unused permissions?`,
            body: (
              <>
                <span>
                  {n === 1 ? 'It has' : 'They have'} not been used for {GRANT_FADE_DAYS} days or more. The
                  agent will ask again before {n === 1 ? 'it' : 'any of them'}. You can undo this for ten
                  minutes.
                </span>
                <ul className="tidy-list">
                  {shown.map(({ grant, idleDays }) => (
                    <li key={grant.id}>
                      <code data-num>
                        {grant.action_pattern} {grant.resource_pattern}
                      </code>
                      <span className="mute" data-num>
                        {' '}
                        {idleDays} days
                      </span>
                    </li>
                  ))}
                  {n > shown.length ? <li className="mute">and {n - shown.length} more</li> : null}
                </ul>
              </>
            ),
            action: n === 1 ? 'Remove permission' : `Remove ${n} permissions`,
          })
        }
      >
        {tidy.isPending ? 'Tidying' : `Tidy ${n} unused`}
      </Button>
      <ConfirmDialog
        copy={confirm}
        onConfirm={() => tidy.mutate()}
        onClose={() => setConfirm(null)}
        protect
      />
    </>
  );
}
