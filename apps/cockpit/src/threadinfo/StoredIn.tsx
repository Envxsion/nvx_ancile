/**
 * ------------------------------------------------------------------
 *  Title    |  Stored in
 *  Ref      |  ROADMAP CS1 · docs/storage.md (Where your chat is kept)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say plainly where a thread is kept: NVX Ancile's data
 *           |  folder always, and each engine folder that holds a copy
 *           |  of the turns it handled, with the file's path. Offer
 *           |  "Clean up the engine's copy" for what Ancile made.
 *  How      |  Reads GET /threads/:id/stored-in when the panel opens.
 *           |  The clean-up asks first, names what goes and what
 *           |  stays and why, and ticks nothing that is yours from
 *           |  the terminal. Core refuses while the session answers.
 *  Note     |  Engine folders are not part of Ancile's backups (said
 *           |  in Settings, Backups). The line is quiet: it is in the
 *           |  thread's details, never beside the answers.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { CleanEngineCopiesResult, CopyKeep, EngineCopy, StoredIn as StoredInData } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { notify } from '../state/notify';
import { ConfirmDialog } from '../ui/Confirm';
import { sizeLabel } from '../ui/filepick/intake';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';

export const storedInKey = (threadId: string) => ['stored-in', threadId] as const;

/** Why a clean-up leaves a copy, in a sentence. */
export const KEEP_WORDS: Record<CopyKeep, string> = {
  yours: 'Started in your terminal, so a clean-up leaves it unless you tick it.',
  excluded: 'In a folder you excluded, so NVX Ancile leaves its files alone.',
  busy: 'Answering now. Try again when it finishes.',
  outside: 'Not a plain file in the engine’s own folder, so it is never touched.',
};

const state = (c: EngineCopy): string => {
  if (!c.exists) return 'The file is not on this computer.';
  if (c.keep) return KEEP_WORDS[c.keep];
  return 'Made by NVX Ancile for this thread.';
};

export function useStoredIn(threadId: string, enabled = true) {
  return useQuery({
    queryKey: storedInKey(threadId),
    enabled,
    staleTime: 0,
    queryFn: () => api.get<StoredInData>(`/threads/${encodeURIComponent(threadId)}/stored-in`),
  });
}

/** What a clean-up would delete and leave, from what Core listed. */
export function cleanPlan(copies: readonly EngineCopy[], includeYours: boolean) {
  const here = copies.filter((c) => c.exists);
  const goes = here.filter((c) => c.keep === null || (c.keep === 'yours' && includeYours));
  const stays = here.filter((c) => !goes.includes(c));
  return { goes, stays, yours: here.filter((c) => c.keep === 'yours') };
}

/** The notice after a clean-up. */
export function cleanedWords(r: CleanEngineCopiesResult): { title: string; body: string } {
  const n = r.deleted.length;
  return {
    title:
      n === 0 ? 'Nothing was deleted' : `Deleted ${n} ${n === 1 ? 'copy' : 'copies'} in the engine’s folder`,
    body: [
      r.kept.length ? `${r.kept.length} left where ${r.kept.length === 1 ? 'it is' : 'they are'}.` : '',
      r.fresh_next ? 'The next Claude Code turn here starts a new session, given the thread so far.' : '',
      'The thread itself is untouched.',
    ]
      .filter(Boolean)
      .join(' '),
  };
}

export function StoredIn({ threadId, enabled = true }: { threadId: string; enabled?: boolean }) {
  const q = useStoredIn(threadId, enabled);
  const [asking, setAsking] = useState(false);
  const [yours, setYours] = useState(false);
  const [busy, setBusy] = useState(false);

  if (q.isPending) return <Skeleton lines={2} label="Finding where this thread is stored" />;
  if (q.isError)
    return <LoadFailed what="Where this thread is stored" error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const copies = d.engines.flatMap((e) => e.copies);
  const plan = cleanPlan(copies, yours);
  const offer = copies.some((c) => c.exists);

  const run = async () => {
    setBusy(true);
    try {
      const r = await api.post<CleanEngineCopiesResult>(
        `/threads/${encodeURIComponent(threadId)}/stored-in/clean`,
        {
          confirm: true,
          include_yours: yours,
        },
      );
      notify({ level: 'success', ...cleanedWords(r) });
    } catch (error) {
      notify({
        level: 'error',
        title: error instanceof ApiCallError ? error.body.error.title : 'The clean-up did not reach Core',
        body:
          error instanceof ApiCallError
            ? [error.body.error.hint, error.body.error.detail].filter(Boolean).join(' ')
            : 'Nothing was deleted. Check that NVX Ancile is running, then try again.',
      });
    } finally {
      setBusy(false);
      setYours(false);
      void q.refetch();
    }
  };

  return (
    <section className="storedin" aria-label="Stored in">
      <h3 className="storedin__head">Stored in</h3>
      <ul className="storedin__list">
        <li>
          <span className="storedin__what">NVX Ancile</span>
          <code className="storedin__path" dir="ltr" title={d.ancile.folder}>
            {d.ancile.folder}
          </code>
          <span className="mute storedin__state">Every thread is kept here, whatever answered it.</span>
        </li>
        {d.engines.map((e) => (
          <li key={e.engine}>
            <span className="storedin__what">Claude Code</span>
            <code className="storedin__path" dir="ltr" title={e.folder}>
              {e.folder}
            </code>
            <ul className="storedin__copies">
              {e.copies.map((c) => (
                <li key={c.session_id}>
                  <code className="storedin__path" dir="ltr" title={c.path ?? undefined}>
                    {c.path ?? `Session ${c.session_id.slice(0, 8)}`}
                  </code>
                  <span className="mute storedin__state">
                    {c.bytes !== null ? `${sizeLabel(c.bytes)}. ` : ''}
                    {state(c)}
                  </span>
                </li>
              ))}
            </ul>
            {e.always_saves ? (
              <span className="mute storedin__state">
                Claude Code always saves a session when it works in a folder.
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {d.engines.length === 0 ? (
        <p className="mute storedin__none">
          {d.model_mode_only
            ? 'Claude Code answered here as a model and saved no session. Nothing else holds this thread.'
            : 'Nothing else holds a copy. API, RunPod and local models leave nothing outside NVX Ancile.'}
        </p>
      ) : null}
      {d.private_flag ? (
        <p className="storedin__flag" role="note">
          This notebook is private, but Claude Code keeps its own copy outside NVX Ancile.
        </p>
      ) : null}
      {offer ? (
        <Button type="button" disabled={busy} data-busy={busy || undefined} onClick={() => setAsking(true)}>
          Clean up the engine’s copy
        </Button>
      ) : null}
      <ConfirmDialog
        copy={
          asking
            ? {
                title: plan.goes.length
                  ? `Delete ${plan.goes.length} ${plan.goes.length === 1 ? 'file' : 'files'} in Claude Code’s folder?`
                  : 'Nothing here would be deleted',
                action: plan.goes.length ? 'Delete the engine’s copy' : 'Close',
                keep: 'Keep them',
                body: (
                  <>
                    <p>
                      This deletes only files Claude Code wrote for this thread. The thread stays in NVX
                      Ancile with every answer.
                    </p>
                    {plan.goes.length ? (
                      <ul className="storedin__plan">
                        {plan.goes.map((c) => (
                          <li key={c.session_id}>
                            <code dir="ltr">{c.path}</code>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {plan.yours.length ? (
                      <label className="storedin__tick">
                        <input type="checkbox" checked={yours} onChange={(e) => setYours(e.target.checked)} />
                        <span>
                          Also delete {plan.yours.length} {plan.yours.length === 1 ? 'session' : 'sessions'}{' '}
                          you started in your terminal
                        </span>
                      </label>
                    ) : null}
                    {plan.stays.filter((c) => !(c.keep === 'yours' && yours)).length ? (
                      <ul className="storedin__plan mute">
                        {plan.stays
                          .filter((c) => !(c.keep === 'yours' && yours))
                          .map((c) => (
                            <li key={c.session_id}>
                              Left: <code dir="ltr">{c.path}</code>. {c.keep ? KEEP_WORDS[c.keep] : ''}
                            </li>
                          ))}
                      </ul>
                    ) : null}
                    <p className="mute">
                      It cannot be undone. Engine folders are not part of NVX Ancile’s backups.
                    </p>
                  </>
                ),
              }
            : null
        }
        onConfirm={() => {
          if (plan.goes.length) void run();
        }}
        onClose={() => {
          setAsking(false);
          setYours(false);
        }}
      />
    </section>
  );
}
