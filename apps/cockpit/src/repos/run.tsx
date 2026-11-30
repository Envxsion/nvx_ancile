/**
 * ------------------------------------------------------------------
 *  Title    |  Running a repository operation from the panel
 *  Ref      |  DESIGN.md §17 · RP1a items 1, 2, 8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One place that runs what a button in the Repo panel
 *           |  asks for: shows that it is busy, says what happened,
 *           |  and, when a push would send what looks like a secret
 *           |  or a file over 50 MB, stops to show the findings first.
 *  How      |  `run` posts the operation (data.ts repoAction). A push,
 *           |  Sync or force push that Core refuses with
 *           |  repo.push_findings opens the findings dialog; "Push
 *           |  anyway" sends the same operation again, acknowledged.
 *           |  A merge that stops on conflicts is said out loud.
 *  Note     |  Buttons here are you acting, so they run at once; the
 *           |  assistant's own tools still pass the gate.
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import type { PushCheck, RepoActionRequest } from '@nvx/contracts';
import { type ReactNode, useEffect, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { reportFailure } from '../ops/common';
import { notify } from '../state/notify';
import { fetchPushCheck, type RepoActionResult, repoAction } from './data';

/** Runs an operation: its words while it works, and a notice when it is done (or an explanation when it is not). */
export type Run = (label: string, op: RepoActionRequest, done?: string) => Promise<RepoActionResult | null>;

/** Operations that can send commits off this computer, and so go through the check first. */
const SENDS = new Set(['push', 'sync', 'force_push']);

interface Held {
  label: string;
  op: RepoActionRequest;
  done?: string;
}

export function useRepoRun(repoId: string): { busy: string | null; run: Run; dialog: ReactNode } {
  const [busy, setBusy] = useState<string | null>(null);
  const [held, setHeld] = useState<Held | null>(null);

  const run: Run = async (label, op, done) => {
    setBusy(label);
    try {
      const r = await repoAction(repoId, op);
      if (r.conflicts?.length)
        notify({
          level: 'warn',
          title: `The merge stopped on ${r.conflicts.length} ${r.conflicts.length === 1 ? 'file' : 'files'}`,
          body: 'Resolve them side by side in the Repo panel, or abort the merge.',
        });
      else if (done) notify({ level: 'success', title: done });
      return r;
    } catch (e) {
      if (e instanceof ApiCallError && e.body.error.code === 'repo.push_findings' && SENDS.has(op.op))
        setHeld({ label, op, ...(done && { done }) });
      else reportFailure(e, label);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const dialog = (
    <PushFindings
      repoId={repoId}
      open={held !== null}
      onClose={() => setHeld(null)}
      onPushAnyway={() => {
        const h = held;
        setHeld(null);
        if (h && SENDS.has(h.op.op))
          void run(h.label, { ...h.op, acknowledge: true } as RepoActionRequest, h.done);
      }}
    />
  );
  return { busy, run, dialog };
}

/** What the check found, by file and kind, never the value; the person decides. */
export function PushFindings({
  repoId,
  open,
  onClose,
  onPushAnyway,
}: {
  repoId: string;
  open: boolean;
  onClose: () => void;
  onPushAnyway: () => void;
}) {
  useLayer(open);
  const [check, setCheck] = useState<PushCheck | null>(null);
  // Read when the dialog opens, so it shows what Core saw, not a cached answer.
  useEffect(() => {
    if (!open) {
      setCheck(null);
      return;
    }
    let live = true;
    fetchPushCheck(repoId)
      .then((c) => live && setCheck(c))
      .catch(() => live && setCheck({ commits: 0, findings: [], incomplete: true }));
    return () => {
      live = false;
    };
  }, [open, repoId]);
  const n = check?.findings.length ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={n === 1 ? 'One thing to check before pushing' : 'Check before pushing'}
      description="These commits hold what looks like a secret or a file over 50 MB. Nothing has been sent."
      footer={
        <>
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={onPushAnyway} disabled={!check}>
            Push anyway
          </Button>
        </>
      }
    >
      {!check ? (
        <p className="mute">Looking at the commits…</p>
      ) : (
        <ul className="repo__findings">
          {check.findings.map((f) => (
            <li key={`${f.commit}:${f.path}:${f.detail}`}>
              <code className="repo__finding-path" title={f.path}>
                {f.path}
              </code>
              <span className="mute">
                {f.kind === 'secret' ? 'Secret' : 'Large file'}. {f.detail} <span data-num>{f.commit}</span>
              </span>
            </li>
          ))}
          {n === 0 ? <li className="mute">Nothing was found this time. Push again.</li> : null}
          {check.incomplete ? (
            <li className="mute">The push is very large, so only part of it could be read.</li>
          ) : null}
        </ul>
      )}
    </Dialog>
  );
}
