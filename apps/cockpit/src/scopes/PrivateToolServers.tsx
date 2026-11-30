/**
 * ------------------------------------------------------------------
 *  Title    |  Tool servers in a private notebook
 *  Ref      |  PF1 (spec PF1) · docs/privacy.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A private notebook does not use a tool server away from
 *           |  this computer unless the person allows that server for
 *           |  that notebook. This is where they say so.
 *  How      |  GET and PUT /privacy/mcp/:notebookId. One switch per
 *           |  server that is away from this computer; servers on this
 *           |  computer are not listed. Nothing shows when there are
 *           |  none. A change is saved at once and is the paired
 *           |  browser's alone, as Core enforces.
 *  Note     |  allowedWords() is the short line the notebook's summary
 *           |  gains while any server is allowed.
 * ------------------------------------------------------------------
 */

import { Switch } from '@nvx/aperture';
import type { PrivateMcpView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { reportFailure } from '../ops/common';

const key = (notebookId: string) => ['privacy', 'mcp', notebookId] as const;

export function usePrivateMcp(notebookId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: key(notebookId ?? ''),
    enabled: !!notebookId && enabled,
    queryFn: () => api.get<PrivateMcpView>(`/privacy/mcp/${encodeURIComponent(notebookId ?? '')}`),
    staleTime: 15_000,
    retry: false,
  });
}

/** "Tool servers allowed here: Linear and Notion", or null when none is. */
export function allowedWords(view: PrivateMcpView | undefined): string | null {
  const names = (view?.servers ?? []).filter((s) => s.remote && s.allowed).map((s) => s.name);
  if (names.length === 0) return null;
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Tool servers allowed here: ${list}`;
}

export function PrivateToolServers({ notebookId }: { notebookId: string }) {
  const q = usePrivateMcp(notebookId);
  const save = useMutation({
    mutationFn: (allowed: string[]) =>
      api.put<PrivateMcpView>(`/privacy/mcp/${encodeURIComponent(notebookId)}`, { allowed }),
    onSuccess: (view) => queryClient.setQueryData(key(notebookId), view),
    onError: (e) => reportFailure(e, 'Saving the tool servers'),
  });
  const remote = (q.data?.servers ?? []).filter((s) => s.remote);
  if (remote.length === 0) return null;
  const allowed = remote.filter((s) => s.allowed).map((s) => s.name);
  return (
    <fieldset className="scope-ed__group" aria-label="Tool servers away from this computer">
      <legend>Tool servers away from this computer</legend>
      <p className="mute">Off in a private notebook unless you allow a server here.</p>
      {remote.map((s) => (
        <div className="scope-row" key={s.name}>
          <div className="scope-row__text">
            <span className="scope-row__label">{s.name}</span>
          </div>
          <Switch
            checked={s.allowed}
            label={`Allow ${s.name} in this notebook`}
            disabled={save.isPending}
            onChange={(on) => save.mutate(on ? [...allowed, s.name] : allowed.filter((n) => n !== s.name))}
          />
        </div>
      ))}
    </fieldset>
  );
}
