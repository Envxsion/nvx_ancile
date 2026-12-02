/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: Undo, as the gate's zero-touch road reads it
 *  Ref      |  plan row AZ1 · permissions/zeroTouchGate.ts ·
 *           |  undo/service.ts (holds, ensureBaseline)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the gate two things about a call in Auto: can
 *           |  Undo put this file back, and has a checkpoint of the
 *           |  folders it works in really been taken before it runs.
 *  How      |  The gate names the workspace by its virtual root and a
 *           |  project folder by its real path; Undo reads the disk.
 *           |  This maps one to the other and asks the service. Undo is
 *           |  wired below the gates, so it is read late.
 *  Note     |  Every doubt is a no: no Undo, a folder that is not
 *           |  there, a baseline that could not be taken. A delete of
 *           |  a file a build makes again (node_modules, dist) needs no
 *           |  checkpoint: it loses nothing.
 * ------------------------------------------------------------------
 */

import { stat } from 'node:fs/promises';
import type { AutonomyTier } from '@nvx/contracts';
import type { ZeroTouchHost } from '../permissions/zeroTouchGate';
import type { UndoService } from '../undo/service';

export function undoForGate(
  service: () => UndoService | null,
  workspace: { root: string; dir: string; real(virtual: string): string | null },
): NonNullable<ZeroTouchHost['undo']> {
  const real = (v: string) => workspace.real(v) ?? v;
  const roots = (rs: string[]) => [...new Set(rs.map((r) => (r === workspace.root ? workspace.dir : r)))];
  const isFolder = async (p: string) => (await stat(p).catch(() => null))?.isDirectory() === true;
  return {
    async holds(c) {
      const svc = service();
      if (!svc || c.action !== 'fs.delete' || !c.resource.startsWith('fs:')) return false;
      const file = real(c.resource.slice(3));
      const rs = roots(c.roots);
      const home = rs.find((r) =>
        file.replace(/\\/g, '/').startsWith(`${r.replace(/\\/g, '/').replace(/\/+$/, '')}/`),
      );
      return home !== undefined && (await svc.holds(file, rs)) && (await svc.baselineOf(c.runId, home));
    },
    async checkpoint(c) {
      const svc = service();
      if (!svc) return false;
      const rs = roots(c.roots);
      if (c.action === 'fs.delete' && c.resource.startsWith('fs:')) {
        const file = real(c.resource.slice(3));
        if (!svc.rebuildable(file, rs) && !(await svc.holds(file, rs))) return false;
      }
      const folders = (await Promise.all(rs.map(async (r) => ((await isFolder(r)) ? r : null)))).filter(
        (r): r is string => r !== null,
      );
      if (folders.length === 0) return false;
      return (await Promise.all(folders.map((f) => svc.ensureBaseline(c.runId, f)))).every(Boolean);
    },
  };
}

/**
 * Is this thread or notebook in the Auto tier? Read for the flows' Human node and the lab's Plan mode. A scope that cannot be read
 * is private (the narrower tier), as the tier routes and the surfaces read it: an error never makes a call looser.
 */
export function inAutoTier(d: {
  effective(refs: { threadId: string | null; notebookId: string | null }): Promise<{ private?: boolean }>;
  tierOf(refs: { threadId: string | null; notebookId: string | null; private: boolean }): AutonomyTier;
}) {
  return async (refs: { threadId: string | null; notebookId: string | null }): Promise<boolean> => {
    const priv = await d
      .effective(refs)
      .then((e) => e.private !== false)
      .catch(() => true);
    return d.tierOf({ ...refs, private: priv }) === 'auto';
  };
}

type Refs = { threadId: string | null; notebookId: string | null };

/** `inAutoTier` over the scope reader and the tier resolver Core already has. */
export const autoTierOf = (
  scopes: { effective(r: Refs): Promise<{ private?: boolean }> },
  autonomy: { for(r: Refs & { private: boolean }): { tier: AutonomyTier } },
) => inAutoTier({ effective: (r) => scopes.effective(r), tierOf: (r) => autonomy.for(r).tier });

/** The same, asked by thread alone (the lab's Plan mode knows only the thread): its notebook is read from the thread. */
export const autoTierOfThread =
  (
    inAuto: (r: Refs) => Promise<boolean>,
    threads: { getThread(id: string): Promise<{ notebook_id?: string | null } | undefined | null> },
  ) =>
  async (threadId: string): Promise<boolean> =>
    inAuto({ threadId, notebookId: (await threads.getThread(threadId))?.notebook_id ?? null });
